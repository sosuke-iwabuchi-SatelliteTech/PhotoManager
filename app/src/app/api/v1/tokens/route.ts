import { NextResponse } from "next/server";
import { errorJson, getSessionUser } from "@/lib/auth";
import { generateApiToken, newId } from "@/lib/crypto";
import { getDb, nowIso } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return errorJson("UNAUTHORIZED", "ログインが必要です。", 401);

  const db = getDb();
  const tokens = db
    .prepare(
      `SELECT id, device_name, token_prefix, last_synced_at, sync_cursor, last_used_at, revoked_at, created_at
       FROM api_tokens
       WHERE user_id = ?
       ORDER BY created_at DESC`,
    )
    .all(user.id);

  return NextResponse.json({ status: "ok", tokens });
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return errorJson("UNAUTHORIZED", "ログインが必要です。", 401);

  let body: { device_name?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return errorJson("INVALID_JSON", "JSONの解析に失敗しました。", 400);
  }

  const deviceName = (body.device_name || "").trim();
  if (!deviceName) {
    return errorJson("INVALID_DEVICE_NAME", "端末名を入力してください。", 400);
  }

  const id = newId("t");
  const token = generateApiToken();
  const now = nowIso();

  getDb()
    .prepare(
      `INSERT INTO api_tokens (id, user_id, device_name, token_hash, token_prefix, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, user.id, deviceName.slice(0, 80), token.hash, token.prefix, now);

  return NextResponse.json(
    {
      status: "ok",
      token: {
        id,
        device_name: deviceName.slice(0, 80),
        token_prefix: token.prefix,
        plain_token: token.plain, // 発行時の1回のみ返却
        created_at: now,
      },
    },
    { status: 201 },
  );
}
