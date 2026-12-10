import { describe, expect, test } from "vitest";
import type { Queryable } from "../db.ts";
import type { AuthConfig } from "../routes/auth.ts";
import { safeNext } from "../routes/auth.ts";
import { post, request } from "../test-utils.ts";
import { createLoginLimiter } from "./limiter.ts";
import { hashPassword, isPasswordHash, verifyPassword } from "./password.ts";
import { createSessionToken, readCookie, readSessionToken, SESSION_COOKIE } from "./session.ts";

const db: Queryable = { query: async () => ({ rows: [{ "?column?": 1 }], rowCount: 1 }) };
const PASSWORD = "correct horse battery staple";
const HASH = await hashPassword(PASSWORD);
const AUTH: AuthConfig = {
  user: "urak",
  passwordHash: HASH,
  secret: "s".repeat(48),
  sessionDays: 7,
  secureCookie: true,
};
const KEY = { secret: AUTH.secret, passwordHash: HASH };

/** The app as the gateway reaches it: from outside loopback, so every rule applies */
const call = (
  path: string,
  init?: RequestInit,
  auth: AuthConfig | null = AUTH,
  limiter = createLoginLimiter(),
) =>
  request(db, path, init, {
    auth,
    authTrustLoopback: false,
    authLimiter: limiter,
    newioEnabled: false,
  });

async function rawCall(path: string, init: RequestInit = {}, auth: AuthConfig | null = AUTH) {
  const { createApp } = await import("../app.ts");
  const server = createApp(db, {
    auth,
    authTrustLoopback: false,
    newioEnabled: false,
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as { port: number };
  try {
    return await fetch(`http://127.0.0.1:${port}${path}`, { redirect: "manual", ...init });
  } finally {
    server.close();
  }
}

const validCookie = () =>
  `${SESSION_COOKIE}=${createSessionToken({ user: "urak", issuedAt: Date.now(), expiresAt: Date.now() + 60_000 }, KEY)}`;

describe("password hashes", () => {
  test("verify the password they were made from, and nothing else", async () => {
    expect(isPasswordHash(HASH)).toBe(true);
    expect(HASH).not.toContain("$");
    expect(HASH).not.toContain(PASSWORD);
    expect(await verifyPassword(PASSWORD, HASH)).toBe(true);
    expect(await verifyPassword(`${PASSWORD} `, HASH)).toBe(false);
    expect(await verifyPassword(PASSWORD, "scrypt:1:2:3:bad")).toBe(false);
    expect(isPasswordHash("plain-text-password")).toBe(false);
  });

  test("salt every hash, so the same password never hashes the same", async () => {
    expect(await hashPassword(PASSWORD)).not.toBe(HASH);
  });
});

describe("session tokens", () => {
  const session = { user: "urak", issuedAt: 1000, expiresAt: 5000 };

  test("carry who signed in until they end", () => {
    const token = createSessionToken(session, KEY);
    expect(readSessionToken(token, KEY, 2000)).toEqual(session);
    expect(readSessionToken(token, KEY, 5000)).toBeNull();
  });

  test("are refused when tampered with, or signed with another secret or password", () => {
    const token = createSessionToken(session, KEY);
    const [payload, signature] = token.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ u: "urak", iat: 1000, exp: 9e15 })).toString(
      "base64url",
    );
    expect(readSessionToken(`${forged}.${signature}`, KEY, 2000)).toBeNull();
    expect(readSessionToken(`${payload}.x${signature}`, KEY, 2000)).toBeNull();
    expect(readSessionToken(token, { ...KEY, secret: "t".repeat(48) }, 2000)).toBeNull();
    expect(readSessionToken(token, { ...KEY, passwordHash: "other" }, 2000)).toBeNull();
    expect(readSessionToken(undefined, KEY)).toBeNull();
  });

  test("read one cookie out of a header", () => {
    expect(readCookie("a=1; aos_session=x.y; b=2", SESSION_COOKIE)).toBe("x.y");
    expect(readCookie("a=1", SESSION_COOKIE)).toBeUndefined();
  });
});

describe("login limiter", () => {
  test("after five failures a client waits out the window; a success clears it", () => {
    let now = 0;
    const limiter = createLoginLimiter({ max: 5, windowMs: 1000, now: () => now });
    for (let i = 0; i < 5; i++) limiter.fail("a");
    expect(limiter.retryAfterMs("a")).toBe(1000);
    expect(limiter.retryAfterMs("b")).toBe(0);
    now = 1001;
    expect(limiter.retryAfterMs("a")).toBe(0);
    limiter.fail("a");
    limiter.succeed("a");
    expect(limiter.retryAfterMs("a")).toBe(0);
  });
});

describe("POST /api/auth/login", () => {
  test("sets an HttpOnly, Secure, SameSite cookie for the right user and password", async () => {
    const res = await rawCall("/api/auth/login", post({ user: "urak", password: PASSWORD }));
    expect(res.status).toBe(204);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^aos_session=[^;]+\./);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Max-Age=604800/);
  });

  test("refuses a wrong password or user name the same way", async () => {
    for (const body of [
      { user: "urak", password: "wrong password!" },
      { user: "admin", password: PASSWORD },
      { user: "", password: "" },
    ]) {
      const { status, body: answer } = await call("/api/auth/login", post(body));
      expect(status).toBe(401);
      expect(answer.error).toBe("invalid_credentials");
    }
  });

  test("blocks a client after five failures, even with the right password", async () => {
    const limiter = createLoginLimiter();
    for (let i = 0; i < 5; i++) {
      await call(
        "/api/auth/login",
        post({ user: "urak", password: "nope nope nope" }),
        AUTH,
        limiter,
      );
    }
    const { status, body } = await call(
      "/api/auth/login",
      post({ user: "urak", password: PASSWORD }),
      AUTH,
      limiter,
    );
    expect(status).toBe(429);
    expect(body.error).toBe("too_many_attempts");
  });

  test("is not there when the login is off", async () => {
    expect(
      (await call("/api/auth/login", post({ user: "urak", password: PASSWORD }), null)).status,
    ).toBe(404);
  });
});

describe("GET /api/auth/check (the gateway's forward_auth)", () => {
  test("lets a valid session through", async () => {
    const res = await rawCall("/api/auth/check", { headers: { cookie: validCookie() } });
    expect(res.status).toBe(204);
  });

  test("sends a person without a session to the login page, and back after", async () => {
    const res = await rawCall("/api/auth/check", {
      headers: { "x-forwarded-uri": "/use-acp/#/kanban" },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      `/login?next=${encodeURIComponent("/use-acp/#/kanban")}`,
    );
  });

  test("answers code without a session with a 401: the API and the hubs' WebSockets", async () => {
    for (const uri of ["/api/kanban/cards", "/acp/claude/message"]) {
      const res = await rawCall("/api/auth/check", {
        headers: { "x-forwarded-uri": uri, cookie: "aos_session=forged.token" },
      });
      expect(res.status, uri).toBe(401);
    }
  });

  test("lets everything through when the login is off", async () => {
    expect((await rawCall("/api/auth/check", {}, null)).status).toBe(204);
  });
});

describe("the API behind the login", () => {
  test("needs a session from outside this machine", async () => {
    const { status, body } = await call("/api/observability/filters");
    expect(status).toBe(401);
    expect(body.error).toBe("unauthenticated");
  });

  test("answers with a session", async () => {
    const res = await rawCall("/api/auth/session", { headers: { cookie: validCookie() } });
    expect(await res.json()).toEqual({ enabled: true, user: "urak" });
  });

  test("lets calls over loopback through: the factory, the kanban worker and the hubs", async () => {
    const { status } = await request(db, "/api/health", undefined, { auth: AUTH });
    expect(status).toBe(200);
    const kanban = await request(db, "/api/auth/session", undefined, { auth: AUTH });
    expect(kanban.body).toEqual({ enabled: true, user: null });
  });

  test("logout clears the cookie", async () => {
    const res = await rawCall("/api/auth/logout", { method: "POST" });
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toMatch(/aos_session=;.*Expires=Thu, 01 Jan 1970/i);
  });
});

describe("safeNext", () => {
  test("keeps a path on this site, and turns anything else into the app's home", () => {
    expect(safeNext("/use-acp/#/kanban")).toBe("/use-acp/#/kanban");
    expect(safeNext("//evil.example")).toBe("/use-acp/");
    expect(safeNext("/\\evil.example")).toBe("/use-acp/");
    expect(safeNext("https://evil.example")).toBe("/use-acp/");
    expect(safeNext(undefined)).toBe("/use-acp/");
  });
});
