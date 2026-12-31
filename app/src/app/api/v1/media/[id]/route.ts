import { NextResponse } from "next/server";
import { errorJson, getSessionUser } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return errorJson("UNAUTHORIZED", "ログインが必要です。", 401);

  const { id } = await context.params;
  let body: { is_favorite?: boolean };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return errorJson("INVALID_JSON", "JSONの解析に失敗しました。", 400);
  }

  const db = getDb();
  const row = db
    .prepare("SELECT id, user_id FROM media_items WHERE id = ? AND deleted_at IS NULL")
    .get(id) as { id: string; user_id: string } | undefined;

  if (!row) return errorJson("NOT_FOUND", "メディアが見つかりません。", 404);
  if (row.user_id !== user.id && user.role !== "admin") {
    return errorJson("FORBIDDEN", "権限がありません。", 403);
  }

  if (typeof body.is_favorite === "boolean") {
    db.prepare("UPDATE media_items SET is_favorite = ? WHERE id = ?").run(
      body.is_favorite ? 1 : 0,
      id,
    );
  }

  const updated = db
    .prepare("SELECT id, is_favorite FROM media_items WHERE id = ?")
    .get(id);

  return NextResponse.json({ status: "ok", media: updated });
}
