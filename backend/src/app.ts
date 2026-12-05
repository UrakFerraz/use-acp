import express from "express";
import type { Queryable } from "./db.ts";
import { errorHandler, notFound } from "./middleware/error.ts";
import { eventsRouter } from "./routes/events.ts";
import { factoryRouter } from "./routes/factory.ts";
import { fsRouter } from "./routes/fs.ts";
import { type GuardianRouterOptions, guardianRouter } from "./routes/guardian.ts";
import { healthRouter } from "./routes/health.ts";
import { kanbanRouter } from "./routes/kanban.ts";
import { type NewioOptions, newioRouter } from "./routes/newio/index.ts";
import { observabilityRouter } from "./routes/observability.ts";

/** Builds the app without listening, so tests can drive it directly. */
export function createApp(
  db: Queryable,
  options: { newio?: NewioOptions; guardian?: GuardianRouterOptions } = {},
): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  const api = express.Router();
  api.use(healthRouter(db));
  api.use(eventsRouter(db));
  api.use(observabilityRouter(db));
  api.use(factoryRouter(db));
  api.use(fsRouter());
  api.use(kanbanRouter(db));
  api.use(newioRouter(db, options.newio));
  // No hubs unless told which: a test app must not reach whatever hubs this machine runs
  api.use(guardianRouter(db, options.guardian ?? { hubPorts: [] }));
  app.use("/api", api);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
