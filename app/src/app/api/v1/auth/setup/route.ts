import { NextResponse } from "next/server";
import { errorJson, setSessionCookie } from "@/lib/auth";
import { hashPassword, newId } from "@/lib/crypto";
import { getDb, nowIso } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const db = getDb();
  const countRow = db.prepare("SELECT COUNT(*) AS count FROM users").get() as { count: number };
  if (countRow.count > 0) {
    return errorJson("ALREADY_INITIALIZED", "初期管理者アカウントはすでに作成されています。", 409);
  }

  let body: { username?: string; password?: string; display_name?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return errorJson("INVALID_JSON", "JSONの解析に失敗しました。", 400);
  }

  const username = (body.username || "").trim();
  const password = body.password || "";
  const displayName = (body.display_name || username).trim();

  if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username)) {
    return errorJson(
      "INVALID_USERNAME",
      "ユーザー名は3〜32文字の半角英数字・ハイフン・アンダースコアで指定してください。",
      400,
    );
  }
  if (password.length < 8) {
    return errorJson("WEAK_PASSWORD", "パスワードは8文字以上で指定してください。", 400);
  }

  const id = newId("u");
  const now = nowIso();
  db.prepare(
    `INSERT INTO users (id, username, password_hash, display_name, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'admin', ?, ?)`,
  ).run(id, username, hashPassword(password), displayName, now, now);

  const res = NextResponse.json(
    {
      status: "ok",
      user: { id, username, display_name: displayName, role: "admin" },
    },
    { status: 201 },
  );
  setSessionCookie(res, id);
  return res;
}
