import type {
  ContextKind,
  ContextPoint,
  ContextScopeView,
  ContextsResponse,
  ContextTimelineResponse,
} from "../contract.ts";
import type { Queryable } from "../db.ts";
import {
  buildWhere,
  costsByKey,
  type Filters,
  hitRate,
  num,
  TOKEN_SUMS,
  type TokenSumRow,
  tokenTotals,
  type Where,
} from "./common.ts";
import { encodeCursor } from "./turns.ts";

interface IdentityRow {
  context_id: string;
  context_parent_id: string | null;
  session_id: string;
  context_kind: ContextKind;
  context_label: string | null;
  harness: string;
  agent_id: string;
  agent_name: string | null;
  vendor: string | null;
  model: string | null;
  effort: string | null;
  included_in_parent: boolean;
  models: Array<string | null>;
  efforts: Array<string | null>;
  first_at: Date;
  last_at: Date;
}

interface SpendRow extends TokenSumRow {
  context_id: string;
  turns: number;
}

interface ReportRow {
  context_id: string;
  occurred_at: Date;
  report: Record<string, unknown>;
}

interface SnapshotRow {
  context_id: string;
  used: string | null;
  size: string | null;
  peak_used: string | null;
  compactions: number;
}

/**
 * A snapshot is a compaction when occupancy fell by at least 20% of the window, or by 30% of what
 * was used when the window is unknown. demo/lib/observability-context.ts uses the same threshold.
 */
const COMPACTION = `(
  previous_used IS NOT NULL AND context_used < previous_used AND (
    (context_size > 0 AND previous_used - context_used >= 0.2 * context_size) OR
    (coalesce(context_size, 0) <= 0 AND previous_used - context_used >= 0.3 * previous_used)
  ))`;

// Every model/effort seen, oldest first, without nulls
const seen = (column: string) =>
  `coalesce(array_agg(${column} ORDER BY occurred_at) FILTER (WHERE ${column} IS NOT NULL),
            '{}') AS ${column}s`;

const distinctInOrder = (values: Array<string | null>) => [
  ...new Set(values.filter((v): v is string => v !== null)),
];

/**
 * One view per context window matching the filters (typically `sessionId=`): the root session's
 * and each child's. Spend comes from `observability_spend`, occupancy from the latest snapshot,
 * cost from the context's own deltas (a teammate's too, though its parent already counts it).
 * A context with only snapshots, or only turns, still appears.
 */
export async function listContexts(
  db: Queryable,
  filters: Filters,
  limit: number,
): Promise<ContextsResponse> {
  const allWhere = buildWhere(["turn", "agent_turn", "context"], filters);
  const identities = await db.query(
    `WITH scoped AS (SELECT * FROM observability_events ${allWhere.sql}),
     latest AS (
       SELECT DISTINCT ON (context_id)
              context_id, context_parent_id, session_id, context_kind, context_label, harness,
              agent_id, agent_name, vendor, model, effort, included_in_parent
         FROM scoped
        ORDER BY context_id, occurred_at DESC, id DESC
     ),
     seen AS (
       SELECT context_id, ${seen("model")}, ${seen("effort")},
              min(occurred_at) AS first_at, max(occurred_at) AS last_at
         FROM scoped
        GROUP BY context_id
     )
     SELECT * FROM latest JOIN seen USING (context_id)
      ORDER BY last_at DESC
      LIMIT $${allWhere.params.length + 1}`,
    [...allWhere.params, limit],
  );
  const rows = identities.rows as IdentityRow[];
  const ids = rows.map((row) => row.context_id);
  if (ids.length === 0) return { contexts: [] };

  const spendWhere = among(buildWhere(["turn", "agent_turn"], filters), ids);
  const spend = await db.query(
    `SELECT context_id, count(*)::int AS turns, ${TOKEN_SUMS}
       FROM observability_spend ${spendWhere.sql}
      GROUP BY context_id`,
    spendWhere.params,
  );

  const snapshotWhere = among(buildWhere(["context"], filters), ids);
  const snapshots = await db.query(
    `SELECT context_id,
            (array_agg(context_used ORDER BY occurred_at DESC, id DESC))[1] AS used,
            (array_agg(context_size ORDER BY occurred_at DESC, id DESC))[1] AS size,
            max(context_used) AS peak_used,
            count(*) FILTER (WHERE ${COMPACTION})::int AS compactions
       FROM (SELECT *, lag(context_used) OVER (PARTITION BY context_id ORDER BY occurred_at, id)
                       AS previous_used
               FROM observability_events ${snapshotWhere.sql}) s
      GROUP BY context_id`,
    snapshotWhere.params,
  );

  const costs = await db.query(
    `SELECT context_id AS key, cost_currency AS currency, sum(cost_delta)::float8 AS amount
       FROM observability_context_cost_deltas ${snapshotWhere.sql}
      GROUP BY context_id, cost_currency`,
    snapshotWhere.params,
  );

  // A report is large (a row per tool, agent and skill), so it rides only on a read of one
  // session's or one context's windows, never on a list across sessions
  const narrowed = Boolean(filters.sessionId || filters.contextId);
  const reports = narrowed
    ? await db.query(
        `SELECT DISTINCT ON (context_id)
                context_id, occurred_at, attributes->'contextReport' AS report
           FROM observability_events ${snapshotWhere.sql}
            AND jsonb_typeof(attributes->'contextReport') = 'object'
          ORDER BY context_id, occurred_at DESC, id DESC`,
        snapshotWhere.params,
      )
    : null;
  const reportById = new Map(
    ((reports?.rows ?? []) as ReportRow[]).map((r) => [
      r.context_id,
      { at: r.occurred_at.toISOString(), report: r.report },
    ]),
  );

  const spendById = new Map((spend.rows as SpendRow[]).map((r) => [r.context_id, r]));
  const snapshotById = new Map((snapshots.rows as SnapshotRow[]).map((r) => [r.context_id, r]));
  const costById = costsByKey(
    costs.rows as Array<{ key: string; currency: string; amount: number }>,
  );

  const contexts: ContextScopeView[] = rows.map((row) => {
    const turn = spendById.get(row.context_id);
    const snapshot = snapshotById.get(row.context_id);
    const used = num(snapshot?.used);
    const size = num(snapshot?.size);
    return {
      contextId: row.context_id,
      parentContextId: row.context_parent_id,
      sessionId: row.session_id,
      kind: row.context_kind,
      label: row.context_label,
      harness: row.harness,
      agentId: row.agent_id,
      agentName: row.agent_name,
      vendor: row.vendor,
      model: row.model,
      effort: row.effort,
      models: distinctInOrder(row.models),
      efforts: distinctInOrder(row.efforts),
      firstAt: row.first_at.toISOString(),
      lastAt: row.last_at.toISOString(),
      turns: turn?.turns ?? 0,
      ...tokenTotals(turn),
      cacheHitRate: hitRate(turn?.cached_read_tokens, turn?.prompt_tokens),
      used,
      size,
      percent: used !== null && size !== null && size > 0 ? (100 * used) / size : null,
      peakUsed: num(snapshot?.peak_used),
      compactions: snapshot?.compactions ?? 0,
      costsByCurrency: costById.get(row.context_id) ?? {},
      includedInParent: row.included_in_parent,
      ...(narrowed ? { report: reportById.get(row.context_id) ?? null } : {}),
    };
  });
  return { contexts };
}

/** Narrows a WHERE to the given contexts. */
function among(where: Where, ids: string[]): Where {
  const params = [...where.params, ids];
  return { sql: `${where.sql} AND context_id = ANY($${params.length})`, params };
}

interface PointRow {
  id: string;
  kind: "turn" | "agent_turn" | "context";
  occurred_at: Date;
  turn_id: string | null;
  context_used: string | null;
  context_size: string | null;
  cost_amount: string | null;
  cost_currency: string | null;
  input_tokens: string | null;
  output_tokens: string | null;
  thought_tokens: string | null;
  cached_read_tokens: string | null;
  cached_write_tokens: string | null;
  total_tokens: string | null;
  duration_ms: number | null;
  model: string | null;
  effort: string | null;
}

/**
 * A context's snapshots and turns, oldest first, keyset-paginated on (occurred_at, id) like
 * `listTurns` but ascending, so a chart can load history forward. Turn tokens come from
 * `observability_spend`, so a team turn shows what the supervisor spent, not its members.
 */
export async function contextTimeline(
  db: Queryable,
  contextId: string,
  limit: number,
  cursor: { occurredAt: string; id: string } | null,
): Promise<ContextTimelineResponse> {
  const params: unknown[] = [contextId];
  let after = "";
  if (cursor) {
    params.push(cursor.occurredAt, cursor.id);
    after = "AND (occurred_at, id) > ($2, $3)";
  }
  params.push(limit + 1);

  const result = await db.query(
    `SELECT * FROM (
       SELECT id, kind, occurred_at, attributes->>'turnId' AS turn_id, context_used, context_size,
              cost_amount, cost_currency, NULL::bigint AS input_tokens,
              NULL::bigint AS output_tokens, NULL::bigint AS thought_tokens,
              NULL::bigint AS cached_read_tokens, NULL::bigint AS cached_write_tokens,
              NULL::bigint AS total_tokens, NULL::integer AS duration_ms, model, effort
         FROM observability_events WHERE kind = 'context' AND context_id = $1
       UNION ALL
       SELECT id, kind, occurred_at, id AS turn_id, NULL, NULL, NULL, NULL, input_tokens,
              output_tokens, thought_tokens, cached_read_tokens, cached_write_tokens,
              total_tokens, duration_ms, model, effort
         FROM observability_spend WHERE context_id = $1
     ) points
     WHERE true ${after}
     ORDER BY occurred_at, id
     LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows as PointRow[];
  const page = rows.slice(0, limit);

  const points: ContextPoint[] = page.map((row) => ({
    at: row.occurred_at.toISOString(),
    kind: row.kind === "context" ? "snapshot" : "turn",
    turnId: row.turn_id,
    used: num(row.context_used),
    size: num(row.context_size),
    costAmount: num(row.cost_amount),
    costCurrency: row.cost_currency,
    inputTokens: num(row.input_tokens),
    outputTokens: num(row.output_tokens),
    thoughtTokens: num(row.thought_tokens),
    cachedReadTokens: num(row.cached_read_tokens),
    cachedWriteTokens: num(row.cached_write_tokens),
    totalTokens: num(row.total_tokens),
    durationMs: row.duration_ms,
    model: row.model,
    effort: row.effort,
  }));

  const last = page[page.length - 1];
  return {
    contextId,
    points,
    nextCursor: rows.length > limit && last ? encodeCursor(last.occurred_at, last.id) : null,
  };
}
