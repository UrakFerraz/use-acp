import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { createLoginLimiter, type LoginLimiter } from "../auth/limiter.ts";
import { verifyPassword } from "../auth/password.ts";
import {
  createSessionToken,
  readCookie,
  readSessionToken,
  SESSION_COOKIE,
} from "../auth/session.ts";

/** The single login a deployment has (AUTH_USER, AUTH_PASSWORD_HASH, SESSION_SECRET) */
export interface AuthConfig {
  user: string;
  passwordHash: string;
  secret: string;
  /** How long a login lasts */
  sessionDays: number;
  /** Secure cookies need HTTPS; off only to try the gate on plain http locally */
  secureCookie: boolean;
}

const loginBody = z.object({
  user: z.string().min(1).max(200),
  password: z.string().min(1).max(1000),
});

/** Paths the gate answers with a 401 rather than a redirect: requests made by code, not people */
const MACHINE_PATHS = /^\/(api|acp)(\/|$)/;

/** A `next` that can only lead somewhere on this site, never off it */
export function safeNext(next: unknown): string {
  return typeof next === "string" && /^\/(?![/\\])/.test(next) && !next.includes("\\")
    ? next
    : "/use-acp/";
}

const isLoopback = (address: string | undefined) =>
  address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";

/**
 * The login (stage 3 of demo/HOSTINGER-PROD-PLAN.md). Without an AuthConfig the routes say auth is
 * off and let everything through, so a developer's own machine works as before.
 *
 * - POST /auth/login checks the password, and sets the session cookie;
 * - POST /auth/logout clears it;
 * - GET /auth/session says whether auth is on and who is signed in;
 * - GET /auth/check is the gateway's forward_auth: 204 with a session; without one, a 401 for
 *   code (/api, /acp) and a redirect to /login for a person.
 */
export function authRouter(
  auth: AuthConfig | null,
  limiter: LoginLimiter = createLoginLimiter(),
): Router {
  const router = Router();
  const key = auth ? { secret: auth.secret, passwordHash: auth.passwordHash } : null;
  const sessionOf = (req: Request) =>
    key ? readSessionToken(readCookie(req.headers.cookie, SESSION_COOKIE), key) : null;
  const cookieOptions = {
    httpOnly: true,
    secure: auth?.secureCookie ?? true,
    // Lax, not Strict: a link to the app from elsewhere still finds you signed in, while other
    // sites' forms, fetches and WebSockets never carry the cookie
    sameSite: "lax" as const,
    path: "/",
  };

  router.get("/auth/session", (req, res) => {
    res.json({ enabled: auth !== null, user: sessionOf(req)?.user ?? null });
  });

  router.post("/auth/login", async (req, res) => {
    if (!auth || !key) {
      res.status(404).json({ error: "not_found", message: "Login is off on this server" });
      return;
    }
    const client = req.ip ?? "unknown";
    const wait = limiter.retryAfterMs(client);
    if (wait > 0) {
      const seconds = Math.ceil(wait / 1000);
      res.setHeader("Retry-After", String(seconds));
      res.status(429).json({
        error: "too_many_attempts",
        message: "Too many failed attempts. Try again later.",
        retryAfterSeconds: seconds,
      });
      return;
    }
    const body = loginBody.safeParse(req.body);
    // Always pay for the hash, so a wrong user name answers as slowly as a wrong password
    const passwordOk = await verifyPassword(
      body.success ? body.data.password : "",
      auth.passwordHash,
    );
    if (!body.success || !passwordOk || body.data.user !== auth.user) {
      limiter.fail(client);
      console.warn(`[auth] failed login from ${client}`);
      res
        .status(401)
        .json({ error: "invalid_credentials", message: "Wrong user name or password" });
      return;
    }
    limiter.succeed(client);
    const now = Date.now();
    const maxAge = auth.sessionDays * 24 * 60 * 60 * 1000;
    const token = createSessionToken(
      { user: auth.user, issuedAt: now, expiresAt: now + maxAge },
      key,
    );
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge });
    console.log(`[auth] ${auth.user} signed in from ${client}`);
    res.status(204).end();
  });

  router.post("/auth/logout", (_req, res) => {
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.status(204).end();
  });

  router.get("/auth/check", (req, res) => {
    if (!auth || sessionOf(req)) {
      res.status(204).end();
      return;
    }
    const uri = req.header("x-forwarded-uri") ?? "/";
    if (MACHINE_PATHS.test(uri)) {
      res.status(401).json({ error: "unauthenticated", message: "Sign in first" });
      return;
    }
    res.redirect(302, `/login?next=${encodeURIComponent(safeNext(uri))}`);
  });

  return router;
}

/**
 * Every other /api route needs a session when auth is on. The gateway already asks /auth/check
 * before it passes anything on; this is the same rule inside, for anything that reaches the
 * backend without the gateway. Calls from this machine itself (the factory's tracer, the kanban
 * worker, the hubs) come over loopback and need none: they run beside the backend, in the same
 * container, and have no cookie to send.
 */
export function requireSession(auth: AuthConfig | null, options: { trustLoopback?: boolean } = {}) {
  const key = auth ? { secret: auth.secret, passwordHash: auth.passwordHash } : null;
  const trustLoopback = options.trustLoopback ?? true;
  return (req: Request, res: Response, next: NextFunction) => {
    if (!key || (trustLoopback && isLoopback(req.socket.remoteAddress))) return next();
    if (readSessionToken(readCookie(req.headers.cookie, SESSION_COOKIE), key)) return next();
    res.status(401).json({ error: "unauthenticated", message: "Sign in first" });
  };
}
