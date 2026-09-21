import express from "express";
import type { Queryable } from "./db.ts";
import { errorHandler, notFound } from "./middleware/error.ts";
import { healthRouter } from "./routes/health.ts";

/** Builds the app without listening, so tests can drive it directly. */
export function createApp(db: Queryable): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  const api = express.Router();
  api.use(healthRouter(db));
  app.use("/api", api);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
