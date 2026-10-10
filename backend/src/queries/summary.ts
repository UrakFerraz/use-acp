import type { GroupBy, SummaryGroup, SummaryResponse } from "../contract.ts";
import type { Queryable } from "../db.ts";
import {
  buildWhere,
  costsByKey,
  type Filters,
  hitRate,
  num,
  roundedOrNull,
  TOKEN_SUMS,
  type TokenSumRow,
  tokenTotals,
} from "./common.ts";

// Fixed column names keyed by an enum the route has already validated
const GROUP_COLUMN: Record<GroupBy, string> = {
  agent: "agent_id",
  model: "model",
  session: "session_id",
  harness: "harness",
  vendor: "vendor",
  effort: "effort",
  context: "context_id",
};

const LABEL_COLUMN: Record<GroupBy, string> = {
  agent: "agent_name",
  model: "model",
  session: "session_id",
  harness: "harness",
  vendor: "vendor",
  effort: "effort",
  context: "coalesce(context_label, context_id)",
};

interface StatsRow extends TokenSumRow {
  key: string | null;
  label: string | null;
  turns: number;
  root_turns: number;
  agent_turns: number;
  reporting_turns: number;
  tool_calls: number;
  errors: number;
  median_ms: number | null;
  p95_ms: number | null;
  slowest_ms: number | null;
  median_first_chunk_ms: number | null;
  median_model_ms: number | null;
  p95_model_ms: number | null;
  permission_wait_ms: number;
  median_tps: number | null;
  first_at: Date;
  last_at: Date;
}

interface CostRow {
  key: string | null;
  label: string | null;
  currency: string;
  amount: number;
  first_at: Date;
  last_at: Date;
}

// null is a real key (turns whose agent exposed no model), so it cannot be a Map key by itself
const keyOf = (key: string | null) => JSON.stringify(key);

/**
 * Totals per value of one dimension.
 *
 * Tokens come from `observability_spend`, which counts each token once, where it was spent: a
 * team member's tokens go to its own model, and the team turn keeps only the supervisor's. Latency
 * is over root turns only; a child turn runs inside one. Cost comes from
 * `observability_cost_deltas`, so it is what was incurred in the range, credited to the model
 * that was active when each snapshot was taken.
 */
export async function summarize(
  db: Queryable,
  groupBy: GroupBy,
  filters: Filters,
  limit: number,
): Promise<SummaryResponse> {
  const column = GROUP_COLUMN[groupBy];

  const spendWhere = buildWhere(["turn", "agent_turn"], filters);
  const stats = await db.query(
    `SELECT ${column} AS key,
            max(${LABEL_COLUMN[groupBy]}) AS label,
            count(*)::int AS turns,
            count(*) FILTER (WHERE kind = 'turn')::int AS root_turns,
            count(*) FILTER (WHERE kind = 'agent_turn')::int AS agent_turns,
            count(total_tokens)::int AS reporting_turns,
            ${TOKEN_SUMS},
            coalesce(sum(tool_calls), 0)::int AS tool_calls,
            count(error)::int AS errors,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms)
              FILTER (WHERE kind = 'turn') AS median_ms,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)
              FILTER (WHERE kind = 'turn') AS p95_ms,
            max(duration_ms) FILTER (WHERE kind = 'turn') AS slowest_ms,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY first_chunk_ms)
              FILTER (WHERE kind = 'turn') AS median_first_chunk_ms,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY model_ms)
              FILTER (WHERE kind = 'turn') AS median_model_ms,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY model_ms)
              FILTER (WHERE kind = 'turn') AS p95_model_ms,
            coalesce(sum(permission_wait_ms) FILTER (WHERE kind = 'turn'), 0)::int
              AS permission_wait_ms,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY output_tokens_per_second)
              FILTER (WHERE kind = 'turn') AS median_tps,
            min(occurred_at) AS first_at,
            max(occurred_at) AS last_at
       FROM observability_spend
       ${spendWhere.sql}
      GROUP BY ${column}
      ORDER BY last_at DESC
      LIMIT $${spendWhere.params.length + 1}`,
    [...spendWhere.params, limit],
  );

  const costWhere = buildWhere(["context"], filters);
  const costs = await db.query(
    `SELECT ${column} AS key, max(${LABEL_COLUMN[groupBy]}) AS label, cost_currency AS currency,
            sum(cost_delta)::float8 AS amount, min(occurred_at) AS first_at,
            max(occurred_at) AS last_at
       FROM observability_cost_deltas
       ${costWhere.sql}
      GROUP BY ${column}, cost_currency`,
    costWhere.params,
  );
  const costRows = costs.rows as CostRow[];
  const costsByGroup = costsByKey(costRows, keyOf);

  const groups: SummaryGroup[] = (stats.rows as StatsRow[]).map((row) => ({
    key: row.key,
    label: row.label,
    turns: row.turns,
    reportingTurns: row.reporting_turns,
    ...tokenTotals(row),
    cacheHitRate: hitRate(row.cached_read_tokens, row.prompt_tokens),
    toolCalls: row.tool_calls,
    errors: row.errors,
    medianMs: roundedOrNull(row.median_ms),
    p95Ms: roundedOrNull(row.p95_ms),
    slowestMs: num(row.slowest_ms),
    medianFirstChunkMs: roundedOrNull(row.median_first_chunk_ms),
    firstAt: row.first_at.toISOString(),
    lastAt: row.last_at.toISOString(),
    costsByCurrency: costsByGroup.get(keyOf(row.key)) ?? {},
    rootTurns: row.root_turns,
    agentTurns: row.agent_turns,
    medianModelMs: roundedOrNull(row.median_model_ms),
    p95ModelMs: roundedOrNull(row.p95_model_ms),
    permissionWaitMs: row.permission_wait_ms,
    medianOutputTokensPerSecond: num(row.median_tps),
  }));

  // A group can have cost and no spend (a session with snapshots and no turns yet)
  const seen = new Set(groups.map((g) => keyOf(g.key)));
  for (const row of costRows) {
    if (seen.has(keyOf(row.key))) continue;
    seen.add(keyOf(row.key));
    const rows = costRows.filter((r) => keyOf(r.key) === keyOf(row.key));
    groups.push({
      key: row.key,
      label: row.label,
      turns: 0,
      reportingTurns: 0,
      ...tokenTotals(undefined),
      cacheHitRate: null,
      toolCalls: 0,
      errors: 0,
      medianMs: null,
      p95Ms: null,
      slowestMs: null,
      medianFirstChunkMs: null,
      firstAt: new Date(Math.min(...rows.map((r) => r.first_at.getTime()))).toISOString(),
      lastAt: new Date(Math.max(...rows.map((r) => r.last_at.getTime()))).toISOString(),
      costsByCurrency: costsByGroup.get(keyOf(row.key)) ?? {},
    });
  }
  groups.sort((a, b) => b.lastAt.localeCompare(a.lastAt));

  return { groupBy, groups: groups.slice(0, limit) };
}
