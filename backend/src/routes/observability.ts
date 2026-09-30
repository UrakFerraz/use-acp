import { Router } from "express";
import { z } from "zod";
import type { Queryable } from "../db.ts";
import { filterSchema, limitSchema } from "../queries/common.ts";
import { contextTimeline, listContexts } from "../queries/contexts.ts";
import { filterOptions } from "../queries/options.ts";
import { sessionRollups } from "../queries/sessions.ts";
import { summarize } from "../queries/summary.ts";
import { decodeCursor, listTurns } from "../queries/turns.ts";

const cursorParam = z.preprocess((v) => (v === "" ? undefined : v), z.string().max(500).optional());

const summaryQuery = filterSchema.extend({
  groupBy: z
    .enum(["agent", "model", "session", "harness", "vendor", "effort", "context"])
    .default("agent"),
  limit: limitSchema(200, 1000),
});

const sessionsQuery = filterSchema.extend({ limit: limitSchema(200, 1000) });

const turnsQuery = filterSchema.extend({
  limit: limitSchema(50, 200),
  before: cursorParam,
});

const contextsQuery = filterSchema.extend({ limit: limitSchema(200, 500) });

const timelineQuery = z.object({ limit: limitSchema(500, 2000), after: cursorParam });

const badCursor = (path: string) => ({
  error: "invalid_request",
  issues: [{ path, message: "Not a cursor this API returned" }],
});

/**
 * The reads behind the dashboards. Every one takes the same filters (from, to, agentId, model,
 * sessionId, harness, vendor, effort, contextId, contextKind); a ZodError from a bad query
 * string becomes a 400 in the error middleware.
 */
export function observabilityRouter(db: Queryable): Router {
  const router = Router();

  router.get("/observability/summary", async (req, res) => {
    const { groupBy, limit, ...filters } = summaryQuery.parse(req.query);
    res.json(await summarize(db, groupBy, filters, limit));
  });

  router.get("/observability/sessions", async (req, res) => {
    const { limit, ...filters } = sessionsQuery.parse(req.query);
    res.json(await sessionRollups(db, filters, limit));
  });

  router.get("/observability/turns", async (req, res) => {
    const { limit, before, ...filters } = turnsQuery.parse(req.query);
    const cursor = before ? decodeCursor(before) : null;
    if (before && !cursor) {
      res.status(400).json(badCursor("before"));
      return;
    }
    res.json(await listTurns(db, filters, limit, cursor));
  });

  router.get("/observability/contexts", async (req, res) => {
    const { limit, ...filters } = contextsQuery.parse(req.query);
    res.json(await listContexts(db, filters, limit));
  });

  router.get("/observability/contexts/:contextId/timeline", async (req, res) => {
    const { limit, after } = timelineQuery.parse(req.query);
    const cursor = after ? decodeCursor(after) : null;
    if (after && !cursor) {
      res.status(400).json(badCursor("after"));
      return;
    }
    res.json(await contextTimeline(db, req.params.contextId, limit, cursor));
  });

  router.get("/observability/filters", async (_req, res) => {
    res.json(await filterOptions(db));
  });

  return router;
}
