import { Router } from "express";
import { z } from "zod";
import type { Queryable } from "../db.ts";

const MAX_EVENTS_PER_REQUEST = 500;
const INT32_MAX = 2_147_483_647;

const count = z.number().int().nonnegative().nullish();
const int32 = z.number().int().nonnegative().max(INT32_MAX);
const timestamp = z.iso.datetime();
const optionalText = (max: number) => z.string().max(max).nullish();

const shared = {
  id: z.string().min(1).max(200),
  occurred_at: timestamp,
  parent_id: optionalText(200),

  agent_id: z.string().min(1).max(100),
  agent_name: optionalText(200),
  model: optionalText(200),
  session_id: z.string().min(1).max(200),
  connection_url: optionalText(2000),

  input_tokens: count,
  output_tokens: count,
  thought_tokens: count,
  cached_read_tokens: count,
  cached_write_tokens: count,
  total_tokens: count,

  context_used: count,
  context_size: count,
  // numeric(18, 8): ten integer digits
  cost_amount: z.number().nonnegative().max(9_999_999_999).nullish(),
  cost_currency: optionalText(10),

  started_at: timestamp.nullish(),
  ended_at: timestamp.nullish(),
  duration_ms: int32.nullish(),
  first_chunk_ms: int32.nullish(),
  tool_calls: int32.nullish(),
  stop_reason: optionalText(100),
  error: optionalText(10_000),
  interrupted: z.boolean().nullish(),

  attributes: z.record(z.string(), z.unknown()).default({}),
};

/**
 * What each `kind` must carry, so a row that would be meaningless in that role is refused at the
 * door instead of surfacing later as a null in a dashboard.
 */
const eventSchema = z.discriminatedUnion("kind", [
  z.object({
    ...shared,
    kind: z.literal("turn"),
    started_at: timestamp,
    ended_at: timestamp,
    duration_ms: int32,
  }),
  z.object({
    ...shared,
    kind: z.literal("context"),
    context_used: z.number().int().nonnegative(),
    context_size: z.number().int().nonnegative(),
  }),
  z.object({
    ...shared,
    kind: z.literal("teammate"),
    parent_id: z.string().min(1).max(200),
  }),
]);

const bodySchema = z.object({
  events: z.array(eventSchema).min(1).max(MAX_EVENTS_PER_REQUEST),
});

// Every column but received_at, which takes its default. jsonb_populate_recordset yields NULL for
// a key the JSON lacks, and an explicit NULL would override a column default, hence COALESCE.
const COLUMNS = [
  "id",
  "kind",
  "occurred_at",
  "parent_id",
  "agent_id",
  "agent_name",
  "model",
  "session_id",
  "connection_url",
  "input_tokens",
  "output_tokens",
  "thought_tokens",
  "cached_read_tokens",
  "cached_write_tokens",
  "total_tokens",
  "context_used",
  "context_size",
  "cost_amount",
  "cost_currency",
  "started_at",
  "ended_at",
  "duration_ms",
  "first_chunk_ms",
  "tool_calls",
  "stop_reason",
  "error",
  "interrupted",
] as const;

// Built from constants above, never from the request: the rows travel as one bound parameter
const INSERT_SQL = `
  INSERT INTO observability_events (${COLUMNS.join(", ")}, attributes)
  SELECT ${COLUMNS.join(", ")}, COALESCE(attributes, '{}'::jsonb)
  FROM jsonb_populate_recordset(null::observability_events, $1::jsonb)
  ON CONFLICT (id) DO NOTHING`;

export function eventsRouter(db: Queryable): Router {
  const router = Router();

  /**
   * Stores a batch. The client mints each id, so a retried request (the network dropped the
   * reply, the page reloaded mid-flight) inserts nothing the second time: `received` counts what
   * was sent, `inserted` what was new.
   */
  router.post("/observability/events", async (req, res) => {
    const { events } = bodySchema.parse(req.body);
    const result = await db.query(INSERT_SQL, [JSON.stringify(events)]);
    res.json({ received: events.length, inserted: result.rowCount ?? 0 });
  });

  return router;
}
