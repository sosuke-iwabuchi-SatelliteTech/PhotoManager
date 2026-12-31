import { NextResponse } from "next/server";
import { errorJson, getApiTokenAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toIsoNoMs(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export async function GET(req: Request) {
  const auth = getApiTokenAuth(req);
  if (!auth) {
    return errorJson("INVALID_TOKEN", "APIトークンが無効または失効しています。", 401);
  }

  const url = new URL(req.url);
  const scope = url.searchParams.get("scope") === "device" ? "device" : "user";
  const db = getDb();

  const tokenRow = db
    .prepare(
      "SELECT id, device_name, last_synced_at, sync_cursor, last_used_at FROM api_tokens WHERE id = ?",
    )
    .get(auth.tokenId) as {
    id: string;
    device_name: string;
    last_synced_at: string | null;
    sync_cursor: string | null;
    last_used_at: string | null;
  };

  const summary =
    scope === "device"
      ? (db
          .prepare(
            `SELECT
               COUNT(*) AS total_count,
               MAX(captured_at) AS latest_captured_at,
               MIN(captured_at) AS oldest_captured_at,
               MAX(created_at) AS latest_created_at
             FROM media_items
             WHERE user_id = ? AND uploaded_token_id = ? AND deleted_at IS NULL`,
          )
          .get(auth.user.id, auth.tokenId) as {
          total_count: number;
          latest_captured_at: string | null;
          oldest_captured_at: string | null;
          latest_created_at: string | null;
        })
      : (db
          .prepare(
            `SELECT
               COUNT(*) AS total_count,
               MAX(captured_at) AS latest_captured_at,
               MIN(captured_at) AS oldest_captured_at,
               MAX(created_at) AS latest_created_at
             FROM media_items
             WHERE user_id = ? AND deleted_at IS NULL`,
          )
          .get(auth.user.id) as {
          total_count: number;
          latest_captured_at: string | null;
          oldest_captured_at: string | null;
          latest_created_at: string | null;
        });

  return NextResponse.json({
    status: "ok",
    scope,
    user: {
      id: auth.user.id,
      username: auth.user.username,
    },
    device: {
      id: tokenRow.id,
      device_name: tokenRow.device_name,
      last_synced_at: tokenRow.last_synced_at,
      sync_cursor: tokenRow.sync_cursor,
      last_used_at: tokenRow.last_used_at,
    },
    media_summary: {
      ...summary,
      latest_captured_at_sec: toIsoNoMs(summary.latest_captured_at),
    },
  });
}
