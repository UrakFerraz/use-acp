import { Router } from "express";
import { z } from "zod";
import type { Queryable } from "../db.ts";
import { limitSchema } from "../queries/common.ts";
import {
  decodeRunCursor,
  eventsPage,
  getRunDetail,
  ingestFactory,
  listEnvelopes,
  listGates,
  listRuns,
  runExists,
  setRunArchived,
} from "../queries/factory.ts";

const timestamp = z.iso.datetime();
const optionalText = (max: number) => z.string().max(max).nullish();
const nonNegativeInt = z.number().int().nonnegative();
const rev = z.number().int().nonnegative().nullish();

const runRowSchema = z.object({
  adw_id: z.string().min(1).max(200),
  adw: z.string().min(1).max(100),
  roster_id: optionalText(100),
  status: z.enum(["running", "success", "failed", "cancelled"]),
  acp_session_id: optionalText(200),
  workspace: optionalText(2000),
  started_at: timestamp,
  ended_at: timestamp.nullish(),
  reason: optionalText(10_000),
  rev,
  attributes: z.record(z.string(), z.unknown()).default({}),
});

const phaseRowSchema = z.object({
  id: z.string().min(1).max(300),
  adw_id: z.string().min(1).max(200),
  seq: nonNegativeInt,
  name: z.string().min(1).max(200),
  kind: z.enum([
    "scout",
    "plan",
    "build",
    "test",
    "review",
    "document",
    "verify",
    "changes",
    "commit",
  ]),
  status: z.enum(["pending", "running", "success", "failed", "skipped"]),
  description: optionalText(10_000),
  started_at: timestamp.nullish(),
  ended_at: timestamp.nullish(),
  accepted: z.boolean().nullish(),
  reason: optionalText(10_000),
  rev,
  attributes: z.record(z.string(), z.unknown()).default({}),
});

const agentSessionRowSchema = z.object({
  id: z.string().min(1).max(300),
  adw_id: z.string().min(1).max(200),
  role: z.string().min(1).max(100),
  agent_id: z.string().min(1).max(100),
  ws_url: optionalText(2000),
  model: optionalText(200),
  effort: optionalText(50),
  acp_session_id: optionalText(200),
  status: z.enum(["active", "closed", "error"]),
  started_at: timestamp.nullish(),
  ended_at: timestamp.nullish(),
  rev,
  attributes: z.record(z.string(), z.unknown()).default({}),
});

const eventRowSchema = z.object({
  id: z.string().min(1).max(200),
  adw_id: z.string().min(1).max(200),
  phase_id: optionalText(300),
  type: z.enum([
    "run_start",
    "run_end",
    "phase_start",
    "phase_end",
    "agent_start",
    "agent_end",
    "tool_call",
    "fix_attempt",
    "gate",
    "commit",
    "log",
    "error",
  ]),
  occurred_at: timestamp,
  role: optionalText(100),
  message: optionalText(10_000),
  payload: z.record(z.string(), z.unknown()).default({}),
});

const envelopeRowSchema = z.object({
  id: z.string().min(1).max(300),
  adw_id: z.string().min(1).max(200),
  phase_id: z.string().min(1).max(300),
  role: z.string().min(1).max(100),
  attempt: nonNegativeInt.nullish(),
  valid: z.boolean(),
  raw: optionalText(100_000),
  data: z.record(z.string(), z.unknown()).default({}),
  errors: z.array(z.unknown()).nullish(),
  rev,
});

const gateCheckSchema = z.object({
  name: z.string().min(1).max(100),
  passed: z.boolean(),
  message: optionalText(2000),
});

const gateRowSchema = z.object({
  id: z.string().min(1).max(300),
  adw_id: z.string().min(1).max(200),
  phase_id: z.string().min(1).max(300),
  attempt: nonNegativeInt.nullish(),
  passed: z.boolean(),
  checks: z.array(gateCheckSchema).default([]),
  rev,
});

const ingestSchema = z
  .object({
    runs: z.array(runRowSchema).max(50).optional(),
    phases: z.array(phaseRowSchema).max(200).optional(),
    agents: z.array(agentSessionRowSchema).max(50).optional(),
    events: z.array(eventRowSchema).max(500).optional(),
    envelopes: z.array(envelopeRowSchema).max(100).optional(),
    gates: z.array(gateRowSchema).max(200).optional(),
  })
  .refine(
    (body) =>
      (body.runs?.length ?? 0) +
        (body.phases?.length ?? 0) +
        (body.agents?.length ?? 0) +
        (body.events?.length ?? 0) +
        (body.envelopes?.length ?? 0) +
        (body.gates?.length ?? 0) >
      0,
    { message: "At least one array must be non-empty" },
  );

const archiveSchema = z.object({ archived: z.boolean() });

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const runsQuerySchema = z.object({
  status: optional(z.enum(["running", "success", "failed", "cancelled"])),
  acpSessionId: optional(z.string().min(1).max(200)),
  includeArchived: optional(z.enum(["true", "false"])).transform((v) => v === "true"),
  before: optional(z.string().max(500)),
  limit: limitSchema(50, 200),
});

const eventsQuerySchema = z.object({
  after: optional(z.coerce.number().int().nonnegative()),
  phaseId: optional(z.string().min(1).max(300)),
  limit: limitSchema(200, 500),
});

const phaseFilterSchema = z.object({
  phaseId: optional(z.string().min(1).max(300)),
});

/**
 * The Software Factory trace: a batch ingest from the factory ACP agent's tracer, and the reads
 * behind the "Software Factory" demo view (run list, run detail, live events, envelopes, gates).
 */
export function factoryRouter(db: Queryable): Router {
  const router = Router();

  /**
   * `events` is append-only, so its count is how many rows were new (`inserted`). Every other
   * table is upserted by primary key, so its count is how many rows were new or updated at an
   * equal or higher `rev` (`upserted`) -- a resend with a `rev` behind the stored one counts as
   * neither.
   */
  router.post("/factory/ingest", async (req, res) => {
    const body = ingestSchema.parse(req.body);
    const counts = await ingestFactory(db, body);
    res.json({
      inserted: { events: counts.events },
      upserted: {
        runs: counts.runs,
        phases: counts.phases,
        agents: counts.agents,
        envelopes: counts.envelopes,
        gates: counts.gates,
      },
    });
  });

  router.post("/factory/runs/:adwId/archive", async (req, res) => {
    const { archived } = archiveSchema.parse(req.body);
    const found = await setRunArchived(db, req.params.adwId, archived);
    if (!found) {
      res.status(404).json({ error: "not_found", message: `No run ${req.params.adwId}` });
      return;
    }
    res.json({ adwId: req.params.adwId, archived });
  });

  router.get("/factory/runs", async (req, res) => {
    const { status, acpSessionId, includeArchived, before, limit } = runsQuerySchema.parse(
      req.query,
    );
    const cursor = before ? decodeRunCursor(before) : null;
    if (before && !cursor) {
      res.status(400).json({
        error: "invalid_request",
        issues: [{ path: "before", message: "Not a cursor this API returned" }],
      });
      return;
    }
    res.json(await listRuns(db, { status, acpSessionId, includeArchived }, limit, cursor));
  });

  router.get("/factory/runs/:adwId", async (req, res) => {
    const detail = await getRunDetail(db, req.params.adwId);
    if (!detail) {
      res.status(404).json({ error: "not_found", message: `No run ${req.params.adwId}` });
      return;
    }
    res.json(detail);
  });

  router.get("/factory/runs/:adwId/events", async (req, res) => {
    if (!(await runExists(db, req.params.adwId))) {
      res.status(404).json({ error: "not_found", message: `No run ${req.params.adwId}` });
      return;
    }
    const { after, phaseId, limit } = eventsQuerySchema.parse(req.query);
    res.json(await eventsPage(db, req.params.adwId, after ?? null, limit, phaseId ?? null));
  });

  router.get("/factory/runs/:adwId/envelopes", async (req, res) => {
    if (!(await runExists(db, req.params.adwId))) {
      res.status(404).json({ error: "not_found", message: `No run ${req.params.adwId}` });
      return;
    }
    const { phaseId } = phaseFilterSchema.parse(req.query);
    res.json(await listEnvelopes(db, req.params.adwId, phaseId ?? null));
  });

  router.get("/factory/runs/:adwId/gates", async (req, res) => {
    if (!(await runExists(db, req.params.adwId))) {
      res.status(404).json({ error: "not_found", message: `No run ${req.params.adwId}` });
      return;
    }
    const { phaseId } = phaseFilterSchema.parse(req.query);
    res.json(await listGates(db, req.params.adwId, phaseId ?? null));
  });

  return router;
}
