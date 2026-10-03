import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * The secret the connector daemon presents. Like Newio's CLI talking to its own daemon over a
 * local socket, it never leaves this machine: the backend writes it to `<home>/daemon-token`
 * (mode 0600) on first start, and the connector reads it from there. NEWIO_DAEMON_TOKEN overrides.
 */
export function loadDaemonToken(home: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env.NEWIO_DAEMON_TOKEN) return env.NEWIO_DAEMON_TOKEN;
  const file = path.join(home, "daemon-token");
  try {
    const token = readFileSync(file, "utf8").trim();
    if (token) return token;
  } catch {
    // Not written yet
  }
  const token = randomBytes(32).toString("hex");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return token;
}

/** An agent's own token, as its MCP server presents it; only its hash is stored */
export function mintToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("hex");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Constant-time comparison, so a wrong token can't be guessed byte by byte */
export function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The bearer token in an Authorization header */
export function bearer(header: string | undefined): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  return match?.[1] ?? null;
}
