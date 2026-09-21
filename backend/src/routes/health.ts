import { Router } from "express";
import type { Queryable } from "../db.ts";

export function healthRouter(db: Queryable): Router {
  const router = Router();

  router.get("/health", async (_req, res) => {
    const started = performance.now();
    try {
      await db.query("SELECT 1");
      res.json({ status: "ok", db: "up", latencyMs: Math.round(performance.now() - started) });
    } catch {
      res.status(503).json({
        status: "degraded",
        db: "down",
        latencyMs: Math.round(performance.now() - started),
      });
    }
  });

  return router;
}
