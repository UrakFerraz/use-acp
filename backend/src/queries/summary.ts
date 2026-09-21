import type { GroupBy, SummaryGroup, SummaryResponse } from "../contract.ts";
import type { Queryable } from "../db.ts";
import { buildWhere, type Filters, num, roundedOrNull } from "./common.ts";

// Fixed column names keyed by an enum the route has already validated
const GROUP_COLUMN: Record<GroupBy, string> = {
  agent: "agent_id",
  model: "model",
  session: "session_id",
};

const LABEL_COLUMN: Record<GroupBy, string> = {
  agent: "agent_name",
  model: "model",
  session: "session_id",
};

interface TurnStatsRow {
  key: string | null;
  label: string | null;
  turns: number;
  reporting_turns: number;
  input_tokens: number;
  output_tokens: number;
  thought_tokens: number;
  cached_read_tokens: number;
  cached_write_tokens: number;
  total_tokens: number;
  tool_calls: number;
  errors: number;
  median_ms: number | null;
  p95_ms: number | null;
  slowest_ms: number | null;
  median_first_chunk_ms: number | null;
  first_at: Date;
  last_at: Date;
}

interface CostRow {
  key: string | null;
  currency: string;
  amount: number;
}

// null is a real key (turns whose agent exposed no model), so it cannot be a Map key by itself
const keyOf = (key: string | null) => JSON.stringify(key);

/**
 * Totals per agent, model or session.
 *
 * Tokens and timing come from `turn` rows only: a team turn's tokens already include its
 * teammates', so counting teammate rows too would double them. Cost is a different kind of
 * number: ACP reports it cumulative per session, so a session's cost is its latest costed
 * `context` row, and only those are summed, per currency.
 *
 * Grouping cost by model attributes a session's whole cost to the model of its latest snapshot,
 * so a session that switched models is not split between them.
 */
export async function summarize(
  db: Queryable,
  groupBy: GroupBy,
  filters: Filters,
  limit: number,
): Promise<SummaryResponse> {
  const column = GROUP_COLUMN[groupBy];

  const turnWhere = buildWhere(["turn"], filters);
  const stats = await db.query(
    `SELECT ${column} AS key,
            max(${LABEL_COLUMN[groupBy]}) AS label,
            count(*)::int AS turns,
            count(total_tokens)::int AS reporting_turns,
            coalesce(sum(input_tokens), 0)::float8 AS input_tokens,
            coalesce(sum(output_tokens), 0)::float8 AS output_tokens,
            coalesce(sum(thought_tokens), 0)::float8 AS thought_tokens,
            coalesce(sum(cached_read_tokens), 0)::float8 AS cached_read_tokens,
            coalesce(sum(cached_write_tokens), 0)::float8 AS cached_write_tokens,
            coalesce(sum(total_tokens), 0)::float8 AS total_tokens,
            coalesce(sum(tool_calls), 0)::int AS tool_calls,
            count(error)::int AS errors,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) AS median_ms,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95_ms,
            max(duration_ms) AS slowest_ms,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY first_chunk_ms) AS median_first_chunk_ms,
            min(occurred_at) AS first_at,
            max(occurred_at) AS last_at
       FROM observability_events
       ${turnWhere.sql}
      GROUP BY ${column}
      ORDER BY last_at DESC
      LIMIT $${turnWhere.params.length + 1}`,
    [...turnWhere.params, limit],
  );

  const costWhere = buildWhere(["context"], filters, ["cost_amount IS NOT NULL"]);
  const costs = await db.query(
    `WITH latest AS (
       SELECT DISTINCT ON (session_id) session_id, agent_id, model, cost_amount, cost_currency
         FROM observability_events
         ${costWhere.sql}
        ORDER BY session_id, occurred_at DESC, id DESC
     )
     SELECT ${column} AS key, cost_currency AS currency, sum(cost_amount)::float8 AS amount
       FROM latest
      GROUP BY ${column}, cost_currency`,
    costWhere.params,
  );

  const costsByKey = new Map<string, Record<string, number>>();
  for (const row of costs.rows as CostRow[]) {
    const byCurrency = costsByKey.get(keyOf(row.key)) ?? {};
    byCurrency[row.currency] = (byCurrency[row.currency] ?? 0) + Number(row.amount);
    costsByKey.set(keyOf(row.key), byCurrency);
  }

  const groups: SummaryGroup[] = (stats.rows as TurnStatsRow[]).map((row) => ({
    key: row.key,
    label: row.label,
    turns: row.turns,
    reportingTurns: row.reporting_turns,
    inputTokens: Number(row.input_tokens),
    outputTokens: Number(row.output_tokens),
    thoughtTokens: Number(row.thought_tokens),
    cachedReadTokens: Number(row.cached_read_tokens),
    cachedWriteTokens: Number(row.cached_write_tokens),
    totalTokens: Number(row.total_tokens),
    toolCalls: row.tool_calls,
    errors: row.errors,
    medianMs: roundedOrNull(row.median_ms),
    p95Ms: roundedOrNull(row.p95_ms),
    slowestMs: num(row.slowest_ms),
    medianFirstChunkMs: roundedOrNull(row.median_first_chunk_ms),
    firstAt: row.first_at.toISOString(),
    lastAt: row.last_at.toISOString(),
    costsByCurrency: costsByKey.get(keyOf(row.key)) ?? {},
  }));

  return { groupBy, groups };
}
