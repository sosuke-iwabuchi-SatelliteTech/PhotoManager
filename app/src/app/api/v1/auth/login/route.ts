import { NextResponse } from "next/server";
import { errorJson, setSessionCookie } from "@/lib/auth";
import { verifyPassword } from "@/lib/crypto";
import { getDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: { username?: string; password?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return errorJson("INVALID_JSON", "JSONの解析に失敗しました。", 400);
  }

  const username = (body.username || "").trim();
  const password = body.password || "";
  if (!username || !password) {
    return errorJson("MISSING_CREDENTIALS", "ユーザー名とパスワードを入力してください。", 400);
  }

  const db = getDb();
  const user = db
    .prepare(
      "SELECT id, username, password_hash, display_name, role FROM users WHERE username = ?",
    )
    .get(username) as
    | {
        id: string;
        username: string;
        password_hash: string;
        display_name: string;
        role: "admin" | "user";
      }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    return errorJson("INVALID_CREDENTIALS", "ユーザー名またはパスワードが正しくありません。", 401);
  }

  const res = NextResponse.json({
    status: "ok",
    user: {
      id: user.id,
      username: user.username,
      display_name: user.display_name,
      role: user.role,
    },
  });
  setSessionCookie(res, user.id);
  return res;
}
