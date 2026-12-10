import express from "express";
import type { LoginLimiter } from "./auth/limiter.ts";
import type { Queryable } from "./db.ts";
import { errorHandler, notFound } from "./middleware/error.ts";
import { type AuthConfig, authRouter, requireSession } from "./routes/auth.ts";
import { eventsRouter } from "./routes/events.ts";
import { factoryRouter } from "./routes/factory.ts";
import { fsRouter } from "./routes/fs.ts";
import { type GuardianRouterOptions, guardianRouter } from "./routes/guardian.ts";
import { healthRouter } from "./routes/health.ts";
import { kanbanRouter } from "./routes/kanban.ts";
import { type NewioOptions, newioRouter } from "./routes/newio/index.ts";
import { observabilityRouter } from "./routes/observability.ts";

export interface AppOptions {
  newio?: NewioOptions;
  /** false leaves Newio's routes out (a deployment without Newio); on by default */
  newioEnabled?: boolean;
  guardian?: GuardianRouterOptions;
  /** The folder picker's root (FS_ROOT); unset, it sees the whole machine from the home folder */
  fsRoot?: string | null;
  /** The login; null or unset leaves the API open, as on a developer's own machine */
  auth?: AuthConfig | null;
  /** Calls over loopback skip the login (true by default); tests turn it off to see the rule */
  authTrustLoopback?: boolean;
  authLimiter?: LoginLimiter;
}

/** Builds the app without listening, so tests can drive it directly. */
export function createApp(db: Queryable, options: AppOptions = {}): express.Express {
  const app = express();
  app.disable("x-powered-by");
  // Behind the gateways (the VPS's Caddy, then this app's own) req.ip is the browser's address,
  // read from X-Forwarded-For past the proxies on private networks
  app.set("trust proxy", "loopback, linklocal, uniquelocal");
  app.use(express.json({ limit: "1mb" }));

  const auth = options.auth ?? null;
  const api = express.Router();
  api.use(healthRouter(db));
  api.use(authRouter(auth, options.authLimiter));
  api.use(requireSession(auth, { trustLoopback: options.authTrustLoopback }));
  api.use(eventsRouter(db));
  api.use(observabilityRouter(db));
  api.use(factoryRouter(db));
  api.use(fsRouter({ root: options.fsRoot ?? null }));
  api.use(kanbanRouter(db));
  if (options.newioEnabled !== false) api.use(newioRouter(db, options.newio));
  // No hubs unless told which: a test app must not reach whatever hubs this machine runs
  api.use(guardianRouter(db, options.guardian ?? { hubPorts: [] }));
  app.use("/api", api);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
