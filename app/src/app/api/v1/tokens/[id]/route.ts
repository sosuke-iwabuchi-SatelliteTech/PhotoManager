import { NextResponse } from "next/server";
import { errorJson, getSessionUser } from "@/lib/auth";
import { getDb, nowIso } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseNullableIso(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === null || value === "") {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false };
  }
  const d = new Date(value.trim());
  if (Number.isNaN(d.getTime())) {
    return { ok: false };
  }
  return { ok: true, value: d.toISOString() };
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return errorJson("UNAUTHORIZED", "ログインが必要です。", 401);

  const { id } = await context.params;
  let body: { last_synced_at?: string | null; sync_cursor?: string | null };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return errorJson("INVALID_JSON", "JSONの解析に失敗しました。", 400);
  }

  const db = getDb();
  const existing = db
    .prepare(
      "SELECT id, last_synced_at, sync_cursor FROM api_tokens WHERE id = ? AND user_id = ?",
    )
    .get(id, user.id) as
    | { id: string; last_synced_at: string | null; sync_cursor: string | null }
    | undefined;

  if (!existing) {
    return errorJson("NOT_FOUND", "トークンが見つかりません。", 404);
  }

  let nextLastSyncedAt = existing.last_synced_at;
  let nextSyncCursor = existing.sync_cursor;

  if ("last_synced_at" in body) {
    const parsed = parseNullableIso(body.last_synced_at);
    if (!parsed.ok) {
      return errorJson("INVALID_DATE", "last_synced_at の日時形式が不正です。", 400);
    }
    nextLastSyncedAt = parsed.value;
  }

  if ("sync_cursor" in body) {
    const parsed = parseNullableIso(body.sync_cursor);
    if (!parsed.ok) {
      return errorJson("INVALID_DATE", "sync_cursor の日時形式が不正です。", 400);
    }
    nextSyncCursor = parsed.value;
  }

  db.prepare(
    "UPDATE api_tokens SET last_synced_at = ?, sync_cursor = ? WHERE id = ? AND user_id = ?",
  ).run(nextLastSyncedAt, nextSyncCursor, id, user.id);

  const updated = db
    .prepare(
      `SELECT id, device_name, token_prefix, last_synced_at, sync_cursor, last_used_at, revoked_at, created_at
       FROM api_tokens WHERE id = ?`,
    )
    .get(id);

  return NextResponse.json({ status: "ok", token: updated });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return errorJson("UNAUTHORIZED", "ログインが必要です。", 401);

  const { id } = await context.params;
  const db = getDb();
  const result = db
    .prepare(
      "UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
    )
    .run(nowIso(), id, user.id);

  if (result.changes === 0) {
    return errorJson("NOT_FOUND", "トークンが見つかりません。", 404);
  }

  return NextResponse.json({ status: "ok" });
}
