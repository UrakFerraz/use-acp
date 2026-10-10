import { Router } from "express";
import { z } from "zod";
import type { Queryable } from "../db.ts";
import {
  harnessOf,
  splitEffort,
  thoughtInOutputOf,
  usageScopeOf,
  vendorOf,
} from "../dimensions.ts";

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

  context_id: optionalText(200),
  context_parent_id: optionalText(200),
  context_kind: z.enum(["session", "teammate", "factory_agent", "subagent"]).nullish(),
  context_label: optionalText(200),
  harness: optionalText(100),
  vendor: optionalText(100),
  effort: optionalText(100),
  included_in_parent: z.boolean().default(false),

  input_tokens: count,
  output_tokens: count,
  thought_tokens: count,
  cached_read_tokens: count,
  cached_write_tokens: count,
  total_tokens: count,
  usage_scope: z.enum(["turn", "last_call", "session_cumulative"]).nullish(),
  usage_source: optionalText(50),
  thought_in_output: z.boolean().nullish(),
  model_exact: optionalText(200),
  model_calls: int32.nullish(),

  context_used: count,
  context_size: count,
  // numeric(18, 8): ten integer digits
  cost_amount: z.number().nonnegative().max(9_999_999_999).nullish(),
  cost_currency: optionalText(10),

  started_at: timestamp.nullish(),
  ended_at: timestamp.nullish(),
  duration_ms: int32.nullish(),
  first_chunk_ms: int32.nullish(),
  first_output_ms: int32.nullish(),
  permission_wait_ms: int32.nullish(),
  permission_requests: int32.nullish(),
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
    kind: z.literal("agent_turn"),
    context_id: z.string().min(1).max(200),
  }),
  // Tabs from before migration 004 still post these; kept for one release
  z.object({
    ...shared,
    kind: z.literal("teammate"),
    parent_id: z.string().min(1).max(200),
  }),
]);

const bodySchema = z.object({
  events: z.array(eventSchema).min(1).max(MAX_EVENTS_PER_REQUEST),
});

type Event = z.infer<typeof eventSchema>;

/**
 * Turns a legacy `teammate` row into the `agent_turn` it now is, and fills every dimension the
 * client left out the way migration 004 backfilled stored rows. What the client sent wins.
 */
export function normalizeEvent(event: Event) {
  const row =
    event.kind === "teammate"
      ? {
          ...event,
          kind: "agent_turn" as const,
          included_in_parent: true,
          context_kind: event.context_kind ?? ("teammate" as const),
          context_id:
            event.context_id ??
            `${event.session_id}:${(event.attributes.role as string | undefined) ?? event.agent_id}`,
          context_parent_id: event.context_parent_id ?? event.session_id,
          context_label: event.context_label ?? (event.attributes.memberName as string | undefined),
          harness: event.harness ?? "teams",
        }
      : event;
  const split =
    row.effort == null ? splitEffort(row.model) : { model: row.model, effort: row.effort };
  return {
    ...row,
    model: split.model,
    effort: split.effort,
    context_id: row.context_id ?? row.session_id,
    context_kind: row.context_kind ?? "session",
    harness: row.harness ?? harnessOf(row.agent_id),
    vendor: row.vendor ?? vendorOf(split.model, row.agent_id),
    // A snapshot has no tokens for a scope to describe
    usage_scope: row.usage_scope ?? (row.kind === "context" ? "turn" : usageScopeOf(row.agent_id)),
    thought_in_output:
      row.thought_in_output ?? (row.kind === "context" ? null : thoughtInOutputOf(row.agent_id)),
  };
}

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
  "context_id",
  "context_parent_id",
  "context_kind",
  "context_label",
  "harness",
  "vendor",
  "effort",
  "included_in_parent",
  "input_tokens",
  "output_tokens",
  "thought_tokens",
  "cached_read_tokens",
  "cached_write_tokens",
  "total_tokens",
  "usage_scope",
  "usage_source",
  "thought_in_output",
  "model_exact",
  "model_calls",
  "context_used",
  "context_size",
  "cost_amount",
  "cost_currency",
  "started_at",
  "ended_at",
  "duration_ms",
  "first_chunk_ms",
  "first_output_ms",
  "permission_wait_ms",
  "permission_requests",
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
    const result = await db.query(INSERT_SQL, [JSON.stringify(events.map(normalizeEvent))]);
    res.json({ received: events.length, inserted: result.rowCount ?? 0 });
  });

  return router;
}
