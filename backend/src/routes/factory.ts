import { Router } from "express";
import { z } from "zod";
import { FACTORY_EVENT_TYPES, type FactoryEventType } from "../contract.ts";
import type { Queryable } from "../db.ts";
import { limitSchema } from "../queries/common.ts";
import {
  decodeRunCursor,
  eventsPage,
  getPrompts,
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
  adw_name: optionalText(500),
  request: optionalText(10_000),
  engineer: optionalText(200),
  config_id: optionalText(200),
  status: z.enum(["running", "success", "fail", "cancelled"]).nullish(),
  acp_session_id: optionalText(200),
  workspace: optionalText(2000),
  error: optionalText(10_000),
  started_at: timestamp.nullish(),
  ended_at: timestamp.nullish(),
  total_tokens: nonNegativeInt.nullish(),
  total_cost: z.number().nonnegative().nullish(),
  rev,
});

const phaseRowSchema = z.object({
  phase_id: z.string().min(1).max(300),
  adw_id: z.string().min(1).max(200),
  seq: nonNegativeInt.nullish(),
  name: optionalText(200),
  kind: z.enum(["engineer", "agent", "code"]).nullish(),
  owner: optionalText(200),
  description: optionalText(10_000),
  status: z.enum(["queued", "running", "success", "fail"]).nullish(),
  attempt: nonNegativeInt.nullish(),
  retries: nonNegativeInt.nullish(),
  error: optionalText(10_000),
  started_at: timestamp.nullish(),
  ended_at: timestamp.nullish(),
  rev,
});

const agentSessionRowSchema = z.object({
  adw_id: z.string().min(1).max(200),
  agent: z.string().min(1).max(100),
  coding_agent: optionalText(100),
  model: optionalText(200),
  thinking: optionalText(50),
  color: optionalText(50),
  purpose: optionalText(2000),
  session_id: optionalText(200),
  context_tokens: nonNegativeInt.nullish(),
  context_window: nonNegativeInt.nullish(),
  last_used_at: timestamp.nullish(),
  rev,
});

const eventRowSchema = z.object({
  event_id: z.string().min(1).max(200),
  adw_id: z.string().min(1).max(200),
  phase_id: optionalText(300),
  parent_id: optionalText(200),
  type: z.enum(FACTORY_EVENT_TYPES as [FactoryEventType, ...FactoryEventType[]]),
  name: optionalText(2000),
  payload: z.record(z.string(), z.unknown()).default({}),
  tokens: nonNegativeInt.nullish(),
  started_at: timestamp,
  ended_at: timestamp.nullish(),
});

const envelopeRowSchema = z.object({
  envelope_id: z.string().min(1).max(300),
  adw_id: z.string().min(1).max(200),
  phase_id: z.string().min(1).max(300),
  agent: z.string().min(1).max(100),
  output_type: z.string().min(1).max(100),
  payload: z.record(z.string(), z.unknown()).nullish(),
  raw: optionalText(100_000),
  valid: z.boolean(),
  attempt: nonNegativeInt.nullish(),
  created_at: timestamp.nullish(),
});

const gateCheckSchema = z.object({
  item: z.string().min(1).max(2000),
  ok: z.boolean(),
  note: z.string().max(20_000).default(""),
});

const gateRowSchema = z.object({
  id: z.string().min(1).max(400),
  adw_id: z.string().min(1).max(200),
  phase_id: z.string().min(1).max(300),
  attempt: nonNegativeInt.nullish(),
  gate: z.string().min(1).max(100),
  passed: z.boolean(),
  violations: z.array(z.string().max(20_000)).default([]),
  checks: z.array(gateCheckSchema).default([]),
  created_at: timestamp.nullish(),
});

const promptRowSchema = z.object({
  id: z.string().min(1).max(400),
  adw_id: z.string().min(1).max(200),
  phase_id: z.string().min(1).max(300),
  agent: z.string().min(1).max(100),
  system_prompt: optionalText(500_000),
  user_prompt: optionalText(500_000),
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
    prompts: z.array(promptRowSchema).max(50).optional(),
  })
  .refine(
    (body) => Object.values(body).reduce((total, rows) => total + (rows?.length ?? 0), 0) > 0,
    { message: "At least one array must be non-empty" },
  );

const archiveSchema = z.object({ archived: z.boolean() });

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const runsQuerySchema = z.object({
  status: optional(z.enum(["running", "success", "fail", "cancelled"])),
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
   * Events, envelopes and gates are append-only, so their counts are how many rows were new
   * (`inserted`). Every other table is upserted by primary key, so its count is how many rows
   * were new or updated at an equal or higher `rev` (`upserted`) -- a resend with a `rev` behind
   * the stored one counts as neither.
   */
  router.post("/factory/ingest", async (req, res) => {
    const body = ingestSchema.parse(req.body);
    const counts = await ingestFactory(db, body);
    res.json({
      inserted: { events: counts.events, envelopes: counts.envelopes, gates: counts.gates },
      upserted: {
        runs: counts.runs,
        phases: counts.phases,
        agents: counts.agents,
        prompts: counts.prompts,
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

  router.get("/factory/runs/:adwId/phases/:phaseId/prompts", async (req, res) => {
    if (!(await runExists(db, req.params.adwId))) {
      res.status(404).json({ error: "not_found", message: `No run ${req.params.adwId}` });
      return;
    }
    res.json(await getPrompts(db, req.params.adwId, req.params.phaseId));
  });

  return router;
}
