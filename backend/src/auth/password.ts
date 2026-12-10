import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * Password hashes for the single login (AUTH_PASSWORD_HASH). scrypt from node:crypto: memory-hard,
 * no dependency. The stored form is `scrypt:<N>:<r>:<p>:<salt>:<hash>`, base64url, with no `$`,
 * so it can sit in a docker-compose env file without being read as a variable.
 */

const PREFIX = "scrypt";
const N = 2 ** 15;
const R = 8;
const P = 1;
const KEY_BYTES = 32;
const SALT_BYTES = 16;
/** scrypt needs 128 * N * r bytes; node's default cap (32 MiB) is exactly that, so give it room */
const MAX_MEM = 64 * 1024 * 1024;

function derive(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, { N: n, r, p, maxmem: MAX_MEM }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, N, R, P);
  return [PREFIX, N, R, P, salt.toString("base64url"), key.toString("base64url")].join(":");
}

/** Whether a stored hash has the shape hashPassword writes; checked once, at startup */
export function isPasswordHash(stored: string): boolean {
  return parse(stored) !== null;
}

function parse(stored: string) {
  const [prefix, n, r, p, salt, key, ...rest] = stored.trim().split(":");
  if (prefix !== PREFIX || rest.length > 0 || !salt || !key) return null;
  const params = [n, r, p].map(Number);
  if (params.some((x) => !Number.isInteger(x) || x <= 0)) return null;
  const [nn, rr, pp] = params as [number, number, number];
  return {
    n: nn,
    r: rr,
    p: pp,
    salt: Buffer.from(salt, "base64url"),
    key: Buffer.from(key, "base64url"),
  };
}

/** Compares in constant time; a malformed hash never matches */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored);
  if (!parsed || parsed.key.length !== KEY_BYTES) return false;
  const key = await derive(password, parsed.salt, parsed.n, parsed.r, parsed.p);
  return timingSafeEqual(key, parsed.key);
}
