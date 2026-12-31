import crypto from "node:crypto";
import fs from "node:fs";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb, nowIso } from "./db";
import { ensureDataDirs } from "./env";
import { sha256Hex } from "./crypto";

export const SESSION_COOKIE_NAME = "pm_session";
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days

export interface SessionUser {
  id: string;
  username: string;
  display_name: string;
  role: "admin" | "user";
}

export interface ApiTokenAuth {
  tokenId: string;
  deviceName: string;
  user: SessionUser;
}

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  const paths = ensureDataDirs();
  if (fs.existsSync(paths.sessionSecretFile)) {
    const existing = fs.readFileSync(paths.sessionSecretFile, "utf8").trim();
    if (existing.length >= 16) {
      return existing;
    }
  }
  const generated = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(paths.sessionSecretFile, generated, { mode: 0o600 });
  return generated;
}

function signPayload(payloadB64: string): string {
  return crypto
    .createHmac("sha256", getSessionSecret())
    .update(payloadB64)
    .digest("base64url");
}

export function createSessionCookieValue(userId: string): string {
  const payload = {
    uid: userId,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SEC,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifySessionCookieValue(value: string | undefined): string | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64);
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      uid?: string;
      exp?: number;
    };
    if (!parsed.uid || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed.uid;
  } catch {
    return null;
  }
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const userId = verifySessionCookieValue(raw);
  if (!userId) return null;

  const db = getDb();
  const user = db
    .prepare(
      "SELECT id, username, display_name, role FROM users WHERE id = ?",
    )
    .get(userId) as SessionUser | undefined;

  return user ?? null;
}

export function setSessionCookie(res: NextResponse, userId: string): void {
  res.cookies.set(SESSION_COOKIE_NAME, createSessionCookieValue(userId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export function getApiTokenAuth(req: Request): ApiTokenAuth | null {
  const authHeader = req.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const plainToken = match[1].trim();
  if (!plainToken) return null;

  const tokenHash = sha256Hex(plainToken);
  const db = getDb();
  const row = db
    .prepare(
      `SELECT
         t.id AS token_id,
         t.device_name,
         u.id AS user_id,
         u.username,
         u.display_name,
         u.role
       FROM api_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND t.revoked_at IS NULL`,
    )
    .get(tokenHash) as
    | {
        token_id: string;
        device_name: string;
        user_id: string;
        username: string;
        display_name: string;
        role: "admin" | "user";
      }
    | undefined;

  if (!row) return null;

  db.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").run(
    nowIso(),
    row.token_id,
  );

  return {
    tokenId: row.token_id,
    deviceName: row.device_name,
    user: {
      id: row.user_id,
      username: row.username,
      display_name: row.display_name,
      role: row.role,
    },
  };
}

export function errorJson(code: string, message: string, status: number) {
  return NextResponse.json(
    {
      status: "error",
      code,
      message,
    },
    { status },
  );
}
