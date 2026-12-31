import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const db = getDb();
  const countRow = db.prepare("SELECT COUNT(*) AS count FROM users").get() as { count: number };
  const user = await getSessionUser();

  return NextResponse.json({
    status: "ok",
    needs_setup: countRow.count === 0,
    user,
  });
}
