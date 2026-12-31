import { NextResponse } from "next/server";
import { errorJson, getSessionUser } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return errorJson("UNAUTHORIZED", "ログインが必要です。", 401);

  const url = new URL(req.url);
  const requestedUserId = url.searchParams.get("user_id") || user.id;
  const favoriteOnly = url.searchParams.get("favorite") === "true";
  const mediaType = url.searchParams.get("type");
  const ymParam = (url.searchParams.get("ym") || "").trim();
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 40), 1), 200);
  const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);

  if (requestedUserId !== user.id && user.role !== "admin") {
    return errorJson("FORBIDDEN", "他のユーザーの写真にはアクセスできません。", 403);
  }

  const baseConditions: string[] = ["m.deleted_at IS NULL"];
  const baseParams: Array<string | number> = [];

  if (requestedUserId === "all" && user.role === "admin") {
    // 管理者のみ全ユーザー横断参照可
  } else {
    baseConditions.push("m.user_id = ?");
    baseParams.push(requestedUserId);
  }

  const conditions: string[] = [...baseConditions];
  const params: Array<string | number> = [...baseParams];

  if (favoriteOnly) {
    conditions.push("m.is_favorite = 1");
  }
  if (mediaType === "image" || mediaType === "video") {
    conditions.push("m.media_type = ?");
    params.push(mediaType);
  }
  if (ymParam === "unknown") {
    conditions.push("m.captured_at IS NULL");
  } else if (/^\d{4}-(0[1-9]|1[0-2])$/.test(ymParam)) {
    const [y, m] = ymParam.split("-").map(Number);
    const startIso = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0)).toISOString();
    const endIso = new Date(Date.UTC(y, m, 1, 0, 0, 0)).toISOString();
    conditions.push("m.captured_at >= ? AND m.captured_at < ?");
    params.push(startIso, endIso);
  }

  const whereClause = conditions.join(" AND ");
  const db = getDb();

  const items = db
    .prepare(
      `SELECT
         m.id,
         m.user_id,
         u.username,
         u.display_name,
         m.original_filename,
         m.mime_type,
         m.media_type,
         m.file_size,
         m.width,
         m.height,
         m.duration_sec,
         m.captured_at,
         m.captured_source,
         m.latitude,
         m.longitude,
         m.altitude,
         m.camera_make,
         m.camera_model,
         m.lens_model,
         m.iso,
         m.f_number,
         m.exposure_time,
         m.focal_length,
         m.is_favorite,
         m.created_at
       FROM media_items m
       JOIN users u ON u.id = m.user_id
       WHERE ${whereClause}
       ORDER BY CASE WHEN m.captured_at IS NULL THEN 1 ELSE 0 END ASC, m.captured_at DESC, m.created_at DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset);

  const monthRows = db
    .prepare(
      `SELECT DISTINCT substr(m.captured_at, 1, 7) AS ym
       FROM media_items m
       WHERE ${baseConditions.join(" AND ")} AND m.captured_at IS NOT NULL
       ORDER BY ym DESC`,
    )
    .all(...baseParams) as Array<{ ym: string }>;

  const unknownRow = db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM media_items m
       WHERE ${baseConditions.join(" AND ")} AND m.captured_at IS NULL`,
    )
    .get(...baseParams) as { count: number };

  const totalRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         MAX(m.captured_at) AS latest_captured_at,
         MAX(m.created_at) AS latest_created_at
       FROM media_items m
       WHERE ${whereClause}`,
    )
    .get(...params) as {
    total: number;
    latest_captured_at: string | null;
    latest_created_at: string | null;
  };

  const syncRow =
    requestedUserId === "all" && user.role === "admin"
      ? (db
          .prepare("SELECT MAX(last_synced_at) AS last_synced_at FROM api_tokens")
          .get() as { last_synced_at: string | null })
      : (db
          .prepare(
            "SELECT MAX(last_synced_at) AS last_synced_at FROM api_tokens WHERE user_id = ?",
          )
          .get(requestedUserId) as { last_synced_at: string | null });

  return NextResponse.json({
    status: "ok",
    total: totalRow.total,
    summary: {
      latest_captured_at: totalRow.latest_captured_at,
      latest_created_at: totalRow.latest_created_at,
      last_synced_at: syncRow.last_synced_at,
    },
    months: monthRows.map((r) => r.ym),
    unknown_count: unknownRow.count,
    limit,
    offset,
    items,
  });
}
