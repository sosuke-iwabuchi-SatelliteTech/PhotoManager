import { NextResponse } from "next/server";
import { errorJson, getSessionUser } from "@/lib/auth";
import { hashPassword, newId } from "@/lib/crypto";
import { getDb, nowIso } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return errorJson("UNAUTHORIZED", "ログインが必要です。", 401);
  if (user.role !== "admin") {
    return errorJson("FORBIDDEN", "管理者権限が必要です。", 403);
  }

  const users = getDb()
    .prepare(
      `SELECT
         u.id,
         u.username,
         u.display_name,
         u.role,
         u.created_at,
         (SELECT COUNT(*) FROM media_items m WHERE m.user_id = u.id AND m.deleted_at IS NULL) AS media_count
       FROM users u
       ORDER BY u.created_at ASC`,
    )
    .all();

  return NextResponse.json({ status: "ok", users });
}

export async function POST(req: Request) {
  const admin = await getSessionUser();
  if (!admin) return errorJson("UNAUTHORIZED", "ログインが必要です。", 401);
  if (admin.role !== "admin") {
    return errorJson("FORBIDDEN", "管理者権限が必要です。", 403);
  }

  let body: {
    username?: string;
    password?: string;
    display_name?: string;
    role?: "admin" | "user";
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return errorJson("INVALID_JSON", "JSONの解析に失敗しました。", 400);
  }

  const username = (body.username || "").trim();
  const password = body.password || "";
  const displayName = (body.display_name || username).trim();
  const role = body.role === "admin" ? "admin" : "user";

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

  const db = getDb();
  const existing = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
  if (existing) {
    return errorJson("USERNAME_EXISTS", "同じユーザー名がすでに登録されています。", 409);
  }

  const id = newId("u");
  const now = nowIso();
  db.prepare(
    `INSERT INTO users (id, username, password_hash, display_name, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, username, hashPassword(password), displayName, role, now, now);

  return NextResponse.json(
    {
      status: "ok",
      user: { id, username, display_name: displayName, role, created_at: now },
    },
    { status: 201 },
  );
}
