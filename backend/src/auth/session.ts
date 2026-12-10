import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The login's session: a cookie holding `<payload>.<signature>`, the payload being who logged in
 * and until when, signed with HMAC-SHA256. Nothing is stored on the server. The key mixes in the
 * password hash, so changing the password ends every session signed before.
 */

export const SESSION_COOKIE = "aos_session";

export interface Session {
  user: string;
  /** When it was issued and when it ends, in ms since the epoch */
  issuedAt: number;
  expiresAt: number;
}

export interface SessionKey {
  secret: string;
  passwordHash: string;
}

function sign(payload: string, key: SessionKey): Buffer {
  return createHmac("sha256", `${key.secret}\n${key.passwordHash}`).update(payload).digest();
}

export function createSessionToken(session: Session, key: SessionKey): string {
  const payload = Buffer.from(
    JSON.stringify({ u: session.user, iat: session.issuedAt, exp: session.expiresAt }),
  ).toString("base64url");
  return `${payload}.${sign(payload, key).toString("base64url")}`;
}

/** The session a token carries, when its signature holds and it hasn't ended; otherwise null */
export function readSessionToken(
  token: string | undefined,
  key: SessionKey,
  now = Date.now(),
): Session | null {
  if (!token) return null;
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length > 0) return null;
  const given = Buffer.from(signature, "base64url");
  const expected = sign(payload, key);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      u?: unknown;
      iat?: unknown;
      exp?: unknown;
    };
    if (
      typeof data.u !== "string" ||
      typeof data.iat !== "number" ||
      typeof data.exp !== "number"
    ) {
      return null;
    }
    if (data.exp <= now) return null;
    return { user: data.u, issuedAt: data.iat, expiresAt: data.exp };
  } catch {
    return null;
  }
}

/** One cookie's value from a Cookie header */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return undefined;
}
