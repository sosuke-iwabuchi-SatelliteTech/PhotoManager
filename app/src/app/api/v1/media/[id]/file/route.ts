import fs from "node:fs";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { errorJson, getSessionUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { resolveSafeDataPath } from "@/lib/env";
import {
  buildCacheRelativePath,
  detectFileSignature,
  generatePreview,
} from "@/lib/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return errorJson("UNAUTHORIZED", "ログインが必要です。", 401);

  const { id } = await context.params;
  const row = getDb()
    .prepare(
      `SELECT id, user_id, relative_path, mime_type, media_type, captured_at, original_filename
       FROM media_items
       WHERE id = ? AND deleted_at IS NULL`,
    )
    .get(id) as
    | {
        id: string;
        user_id: string;
        relative_path: string;
        mime_type: string;
        media_type: "image" | "video";
        captured_at: string | null;
        original_filename: string;
      }
    | undefined;

  if (!row) return errorJson("NOT_FOUND", "メディアが見つかりません。", 404);
  if (row.user_id !== user.id && user.role !== "admin") {
    return errorJson("FORBIDDEN", "権限がありません。", 403);
  }

  const absPath = resolveSafeDataPath(row.relative_path);
  if (!fs.existsSync(absPath)) {
    return errorJson("FILE_MISSING", "保存ファイルが見つかりません。", 404);
  }

  const stat = fs.statSync(absPath);
  const contentType =
    row.mime_type && row.mime_type !== "application/octet-stream"
      ? row.mime_type
      : detectFileSignature(absPath)?.mimeType || row.mime_type;

  const url = new URL(req.url);
  if (url.searchParams.get("preview") === "1" && row.media_type === "image") {
    const previewRel = buildCacheRelativePath(
      row.user_id,
      row.captured_at,
      row.id,
      "preview",
    );
    const previewAbs = resolveSafeDataPath(previewRel);
    if (!fs.existsSync(previewAbs)) {
      await generatePreview(row.relative_path, row.user_id, row.id, row.captured_at);
    }
    if (fs.existsSync(previewAbs)) {
      const previewBuf = await fs.promises.readFile(previewAbs);
      return new NextResponse(previewBuf, {
        status: 200,
        headers: {
          "Content-Type": "image/webp",
          "Cache-Control": "private, max-age=31536000, immutable",
        },
      });
    }
  }

  const rangeHeader = req.headers.get("range");

  // 動画シーク対応のため Range リクエストを処理
  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      const chunkSize = end - start + 1;
      const nodeStream = fs.createReadStream(absPath, { start, end });
      return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
        status: 206,
        headers: {
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": String(chunkSize),
          "Content-Type": contentType,
        },
      });
    }
  }

  const nodeStream = fs.createReadStream(absPath);
  return new NextResponse(Readable.toWeb(nodeStream) as ReadableStream, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(stat.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
