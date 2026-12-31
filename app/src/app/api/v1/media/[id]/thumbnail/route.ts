import fs from "node:fs";
import { NextResponse } from "next/server";
import { errorJson, getSessionUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { resolveSafeDataPath } from "@/lib/env";
import { generateThumbnail } from "@/lib/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return errorJson("UNAUTHORIZED", "ログインが必要です。", 401);

  const { id } = await context.params;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, user_id, relative_path, thumb_relative_path, media_type, captured_at
       FROM media_items
       WHERE id = ? AND deleted_at IS NULL`,
    )
    .get(id) as
    | {
        id: string;
        user_id: string;
        relative_path: string;
        thumb_relative_path: string | null;
        media_type: "image" | "video";
        captured_at: string | null;
      }
    | undefined;

  if (!row) return errorJson("NOT_FOUND", "メディアが見つかりません。", 404);
  if (row.user_id !== user.id && user.role !== "admin") {
    return errorJson("FORBIDDEN", "権限がありません。", 403);
  }

  let thumbRel = row.thumb_relative_path;
  if (!thumbRel || !fs.existsSync(resolveSafeDataPath(thumbRel))) {
    thumbRel = await generateThumbnail(
      row.relative_path,
      row.user_id,
      row.id,
      row.media_type,
      row.captured_at,
    );
    if (thumbRel) {
      db.prepare("UPDATE media_items SET thumb_relative_path = ? WHERE id = ?").run(
        thumbRel,
        row.id,
      );
    }
  }

  if (!thumbRel) {
    return errorJson("THUMBNAIL_FAILED", "サムネイルを生成できませんでした。", 404);
  }

  const absThumb = resolveSafeDataPath(thumbRel);
  const buffer = await fs.promises.readFile(absThumb);
  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
