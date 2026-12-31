import fs from "node:fs";
import { NextResponse } from "next/server";
import { getDb, nowIso } from "@/lib/db";
import { ensureDataDirs } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const paths = ensureDataDirs();
    fs.accessSync(paths.root, fs.constants.R_OK | fs.constants.W_OK);
    getDb().prepare("SELECT 1").get();

    return NextResponse.json({
      status: "ok",
      storage_ready: true,
      timestamp: nowIso(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: "error",
        storage_ready: false,
        message: err instanceof Error ? err.message : "Storage check failed",
        timestamp: nowIso(),
      },
      { status: 503 },
    );
  }
}
