import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { errorJson, getApiTokenAuth } from "@/lib/auth";
import { newId } from "@/lib/crypto";
import { getDb, nowIso } from "@/lib/db";
import { ensureDataDirs, resolveSafeDataPath } from "@/lib/env";
import {
  buildUniqueMediaRelativePath,
  detectFileSignature,
  detectMediaType,
  ensureFilenameExtension,
  extractMediaMeta,
  generatePreview,
  generateThumbnail,
  guessMimeType,
  sanitizeFilename,
} from "@/lib/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function writeFileStreamAndHash(
  file: File,
  destPath: string,
): Promise<{ sha256: string; size: number }> {
  const hash = crypto.createHash("sha256");
  const out = fs.createWriteStream(destPath);
  const reader = file.stream().getReader();
  let size = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        hash.update(value);
        size += value.byteLength;
        if (!out.write(value)) {
          await new Promise<void>((resolve) => out.once("drain", resolve));
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.on("error", reject);
    });
    return { sha256: hash.digest("hex"), size };
  } catch (err) {
    out.destroy();
    fs.rmSync(destPath, { force: true });
    throw err;
  }
}

export async function POST(req: Request) {
  const auth = getApiTokenAuth(req);
  if (!auth) {
    return errorJson("INVALID_TOKEN", "APIトークンが無効または失効しています。", 401);
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return errorJson("INVALID_FORM", "multipart/form-data の解析に失敗しました。", 400);
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return errorJson("MISSING_FILE", "file フィールドが必要です。", 400);
  }

  const clientFilenameRaw = formData.get("client_filename");
  const clientFilename = sanitizeFilename(
    typeof clientFilenameRaw === "string" && clientFilenameRaw.trim()
      ? clientFilenameRaw.trim()
      : file.name || "upload.bin",
  );
  const capturedAtRaw = formData.get("captured_at");
  const clientCapturedAt =
    typeof capturedAtRaw === "string" && capturedAtRaw.trim()
      ? capturedAtRaw.trim()
      : null;
  const syncCursorRaw = formData.get("sync_cursor");
  const syncCursorInput =
    typeof syncCursorRaw === "string" && syncCursorRaw.trim()
      ? new Date(syncCursorRaw.trim())
      : null;
  const validSyncCursor =
    syncCursorInput && !Number.isNaN(syncCursorInput.getTime())
      ? syncCursorInput.toISOString()
      : null;

  const paths = ensureDataDirs();
  const tmpFile = path.join(paths.tmpDir, `${newId("tmp")}.part`);

  let tmpCleaned = false;
  const cleanupTmp = () => {
    if (!tmpCleaned) {
      tmpCleaned = true;
      fs.rmSync(tmpFile, { force: true });
    }
  };

  try {
    const { sha256, size } = await writeFileStreamAndHash(file, tmpFile);
    if (size === 0) {
      cleanupTmp();
      return errorJson("EMPTY_FILE", "空のファイルはアップロードできません。", 400);
    }

    const db = getDb();
    const existing = db
      .prepare(
        `SELECT id, sha256, captured_at FROM media_items
         WHERE user_id = ? AND sha256 = ?`,
      )
      .get(auth.user.id, sha256) as
      | { id: string; sha256: string; captured_at: string }
      | undefined;

    if (existing) {
      cleanupTmp();
      const now = nowIso();
      if (validSyncCursor) {
        db.prepare(
          "UPDATE api_tokens SET last_synced_at = ?, sync_cursor = ? WHERE id = ?",
        ).run(now, validSyncCursor, auth.tokenId);
      } else {
        db.prepare("UPDATE api_tokens SET last_synced_at = ? WHERE id = ?").run(
          now,
          auth.tokenId,
        );
      }

      const summary = db
        .prepare(
          `SELECT MAX(captured_at) AS latest_captured_at
           FROM media_items WHERE user_id = ? AND deleted_at IS NULL`,
        )
        .get(auth.user.id) as { latest_captured_at: string | null };

      const tokenRow = db
        .prepare("SELECT sync_cursor FROM api_tokens WHERE id = ?")
        .get(auth.tokenId) as { sync_cursor: string | null };

      return NextResponse.json(
        {
          status: "ok",
          result: "duplicate",
          media: existing,
          sync: {
            latest_captured_at: summary.latest_captured_at,
            sync_cursor: tokenRow.sync_cursor,
          },
        },
        { status: 200 },
      );
    }

    const signature = detectFileSignature(tmpFile);
    const filenameWithExt = ensureFilenameExtension(
      clientFilename,
      file.name,
      file.type,
      signature,
    );
    const mimeType =
      signature?.mimeType || guessMimeType(filenameWithExt, file.type);
    const mediaType =
      signature?.mediaType || detectMediaType(filenameWithExt, mimeType);
    const meta = await extractMediaMeta(tmpFile, mediaType, clientCapturedAt);

    const relativePath = buildUniqueMediaRelativePath(
      auth.user.id,
      meta.capturedAt,
      filenameWithExt,
    );
    const destAbs = resolveSafeDataPath(relativePath);

    try {
      fs.renameSync(tmpFile, destAbs);
      tmpCleaned = true;
    } catch {
      // デバイス跨ぎ等のフォールバック
      fs.copyFileSync(tmpFile, destAbs);
      cleanupTmp();
    }

    const mediaId = newId("m");
    const now = nowIso();

    db.prepare(
      `INSERT INTO media_items (
         id, user_id, uploaded_token_id, sha256, relative_path, thumb_relative_path,
         original_filename, mime_type, media_type, file_size, width, height, duration_sec,
         captured_at, captured_source,
         latitude, longitude, altitude,
         camera_make, camera_model, lens_model,
         iso, f_number, exposure_time, focal_length, exif_json,
         is_favorite, deleted_at, created_at
       ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`,
    ).run(
      mediaId,
      auth.user.id,
      auth.tokenId,
      sha256,
      relativePath,
      filenameWithExt,
      mimeType,
      mediaType,
      size,
      meta.width,
      meta.height,
      meta.durationSec,
      meta.capturedAt,
      meta.capturedSource,
      meta.latitude,
      meta.longitude,
      meta.altitude,
      meta.cameraMake,
      meta.cameraModel,
      meta.lensModel,
      meta.iso,
      meta.fNumber,
      meta.exposureTime,
      meta.focalLength,
      meta.exifJson,
      now,
    );

    if (validSyncCursor) {
      db.prepare(
        "UPDATE api_tokens SET last_synced_at = ?, sync_cursor = ? WHERE id = ?",
      ).run(now, validSyncCursor, auth.tokenId);
    } else {
      db.prepare("UPDATE api_tokens SET last_synced_at = ? WHERE id = ?").run(
        now,
        auth.tokenId,
      );
    }

    // レスポンスを待たせずバックグラウンドでサムネイル・プレビュー生成
    void generateThumbnail(
      relativePath,
      auth.user.id,
      mediaId,
      mediaType,
      meta.capturedAt,
    ).then((thumbRel) => {
      if (thumbRel) {
        getDb()
          .prepare("UPDATE media_items SET thumb_relative_path = ? WHERE id = ?")
          .run(thumbRel, mediaId);
      }
    });
    if (mediaType === "image") {
      void generatePreview(relativePath, auth.user.id, mediaId, meta.capturedAt);
    }

    const summary = db
      .prepare(
        `SELECT MAX(captured_at) AS latest_captured_at
         FROM media_items WHERE user_id = ? AND deleted_at IS NULL`,
      )
      .get(auth.user.id) as { latest_captured_at: string | null };

    const tokenRow = db
      .prepare("SELECT sync_cursor FROM api_tokens WHERE id = ?")
      .get(auth.tokenId) as { sync_cursor: string | null };

    return NextResponse.json(
      {
        status: "ok",
        result: "created",
        media: {
          id: mediaId,
          sha256,
          relative_path: relativePath,
          captured_at: meta.capturedAt,
          captured_source: meta.capturedSource,
          media_type: mediaType,
          file_size: size,
        },
        sync: {
          latest_captured_at: summary.latest_captured_at,
          sync_cursor: tokenRow.sync_cursor,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    cleanupTmp();
    return errorJson(
      "UPLOAD_FAILED",
      err instanceof Error ? err.message : "アップロード処理に失敗しました。",
      500,
    );
  }
}
