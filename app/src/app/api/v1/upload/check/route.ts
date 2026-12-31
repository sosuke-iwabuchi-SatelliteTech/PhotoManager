import { NextResponse } from "next/server";
import { errorJson, getApiTokenAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const auth = getApiTokenAuth(req);
  if (!auth) {
    return errorJson("INVALID_TOKEN", "APIトークンが無効または失効しています。", 401);
  }

  let body: { hashes?: string[] };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return errorJson("INVALID_JSON", "JSONの解析に失敗しました。", 400);
  }

  const hashes = Array.isArray(body.hashes)
    ? Array.from(
        new Set(
          body.hashes
            .filter((h): h is string => typeof h === "string")
            .map((h) => h.trim().toLowerCase())
            .filter((h) => /^[0-9a-f]{64}$/.test(h)),
        ),
      ).slice(0, 500)
    : [];

  if (hashes.length === 0) {
    return NextResponse.json({ status: "ok", existing: [], missing: [] });
  }

  const placeholders = hashes.map(() => "?").join(",");
  const rows = getDb()
    .prepare(
      `SELECT sha256 FROM media_items
       WHERE user_id = ? AND deleted_at IS NULL AND sha256 IN (${placeholders})`,
    )
    .all(auth.user.id, ...hashes) as Array<{ sha256: string }>;

  const existingSet = new Set(rows.map((r) => r.sha256));
  const existing = hashes.filter((h) => existingSet.has(h));
  const missing = hashes.filter((h) => !existingSet.has(h));

  return NextResponse.json({
    status: "ok",
    existing,
    missing,
  });
}
