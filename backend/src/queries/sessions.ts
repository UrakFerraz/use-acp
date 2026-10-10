import type { Cost, SessionRollup, SessionsResponse, SessionTotals } from "../contract.ts";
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

interface SpendRow extends TokenSumRow {
  session_id: string;
  agent_id: string;
  agent_name: string | null;
  label: string | null;
  model: string | null;
  harness: string;
  vendor: string | null;
  effort: string | null;
  turns: number;
  reporting_turns: number;
  tool_calls: number;
  errors: number;
  finished: number;
  median_ms: number | null;
  slowest_ms: number | null;
  median_first_chunk_ms: number | null;
  median_model_ms: number | null;
  permission_wait_ms: number;
  permission_requests: number;
  median_tps: number | null;
  first_at: Date;
  last_at: Date;
}

interface ContextRow {
  session_id: string;
  agent_id: string;
  agent_name: string | null;
  label: string | null;
  model: string | null;
  harness: string;
  vendor: string | null;
  effort: string | null;
  context_used: string | null;
  context_size: string | null;
  peak_percent: number | null;
  first_at: Date;
  last_at: Date;
}

// The session's own identity comes from its root rows; a session with only child rows (a
// factory run's agents) falls back to those
const identity = (column: string) =>
  `coalesce((array_agg(${column} ORDER BY occurred_at DESC)
               FILTER (WHERE context_id = session_id))[1],
            (array_agg(${column} ORDER BY occurred_at DESC))[1]) AS ${column}`;

// Only the root's own label names the session; a teammate's or factory agent's does not
const ROOT_LABEL = `(array_agg(context_label ORDER BY occurred_at DESC)
                      FILTER (WHERE context_id = session_id AND context_label IS NOT NULL))[1]
                    AS label`;

/**
 * One row per root session, in the shape of the dashboard's `SessionAggregates`, so the existing
 * session table renders it unchanged.
 *
 * Tokens are every unit of spend in the session (root turns, team members, factory agents), each
 * counted once. Latency is over root turns. Occupancy is the root context's latest snapshot;
 * `contexts` and `peakContextPercent` look at every window. Cost is the sum of every context's
 * deltas. A session can have snapshots and no turns (resumed, then left alone), or turns and no
 * snapshots (an agent that never sends `usage_update`), so the rows are the union of both.
 */
export async function sessionRollups(
  db: Queryable,
  filters: Filters,
  limit: number,
): Promise<SessionsResponse> {
  const spendWhere = buildWhere(["turn", "agent_turn"], filters);
  const spend = await db.query(
    `SELECT session_id,
            ${identity("agent_id")}, ${identity("agent_name")}, ${ROOT_LABEL}, ${identity("model")},
            ${identity("harness")}, ${identity("vendor")}, ${identity("effort")},
            count(*) FILTER (WHERE kind = 'turn')::int AS turns,
            count(total_tokens)::int AS reporting_turns,
            ${TOKEN_SUMS},
            coalesce(sum(tool_calls) FILTER (WHERE kind = 'turn'), 0)::int AS tool_calls,
            count(error) FILTER (WHERE kind = 'turn')::int AS errors,
            count(duration_ms) FILTER (WHERE kind = 'turn')::int AS finished,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms)
              FILTER (WHERE kind = 'turn') AS median_ms,
            max(duration_ms) FILTER (WHERE kind = 'turn') AS slowest_ms,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY first_chunk_ms)
              FILTER (WHERE kind = 'turn') AS median_first_chunk_ms,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY model_ms)
              FILTER (WHERE kind = 'turn') AS median_model_ms,
            coalesce(sum(permission_wait_ms) FILTER (WHERE kind = 'turn'), 0)::int
              AS permission_wait_ms,
            coalesce(sum(permission_requests) FILTER (WHERE kind = 'turn'), 0)::int
              AS permission_requests,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY output_tokens_per_second)
              FILTER (WHERE kind = 'turn') AS median_tps,
            min(occurred_at) AS first_at,
            max(occurred_at) AS last_at
       FROM observability_spend
       ${spendWhere.sql}
      GROUP BY session_id`,
    spendWhere.params,
  );

  // Per session: the root's latest snapshot, and the fullest of every context's latest one
  const contextWhere = buildWhere(["context"], filters);
  const contexts = await db.query(
    `WITH latest AS (
       SELECT DISTINCT ON (context_id) *
         FROM observability_events
         ${contextWhere.sql}
        ORDER BY context_id, occurred_at DESC, id DESC
     )
     SELECT session_id,
            ${identity("agent_id")}, ${identity("agent_name")}, ${ROOT_LABEL}, ${identity("model")},
            ${identity("harness")}, ${identity("vendor")}, ${identity("effort")},
            (array_agg(context_used) FILTER (WHERE context_id = session_id))[1] AS context_used,
            (array_agg(context_size) FILTER (WHERE context_id = session_id))[1] AS context_size,
            (max(100.0 * context_used / context_size) FILTER (WHERE context_size > 0))::float8
              AS peak_percent,
            min(occurred_at) AS first_at,
            max(occurred_at) AS last_at
       FROM latest
      GROUP BY session_id`,
    contextWhere.params,
  );
  // The fullest any window has been, over every snapshot and not only each window's latest
  const peaks = await db.query(
    `SELECT session_id,
            (max(100.0 * context_used / context_size) FILTER (WHERE context_size > 0))::float8
              AS peak_ever
       FROM observability_events
       ${contextWhere.sql}
      GROUP BY session_id`,
    contextWhere.params,
  );
  // Windows seen in either spend or snapshots
  const allWhere = buildWhere(["turn", "agent_turn", "context"], filters);
  const windows = await db.query(
    `SELECT session_id, count(DISTINCT context_id)::int AS contexts
       FROM observability_events
       ${allWhere.sql}
      GROUP BY session_id`,
    allWhere.params,
  );

  const costs = await db.query(
    `SELECT session_id AS key, cost_currency AS currency, sum(cost_delta)::float8 AS amount
       FROM observability_cost_deltas
       ${contextWhere.sql}
      GROUP BY session_id, cost_currency`,
    contextWhere.params,
  );

  const spendBySession = new Map((spend.rows as SpendRow[]).map((r) => [r.session_id, r]));
  const contextBySession = new Map((contexts.rows as ContextRow[]).map((r) => [r.session_id, r]));
  const windowsBySession = new Map(
    (windows.rows as Array<{ session_id: string; contexts: number }>).map((r) => [
      r.session_id,
      r.contexts,
    ]),
  );
  const costBySession = costsByKey(
    costs.rows as Array<{ key: string; currency: string; amount: number }>,
  );
  const peakBySession = new Map(
    (peaks.rows as Array<{ session_id: string; peak_ever: number | null }>).map((r) => [
      r.session_id,
      r.peak_ever,
    ]),
  );

  const ids = new Set([...spendBySession.keys(), ...contextBySession.keys()]);
  const sessions: SessionRollup[] = [...ids].map((sessionId) => {
    const turn = spendBySession.get(sessionId);
    const context = contextBySession.get(sessionId);
    const contextUsed = num(context?.context_used);
    const costsByCurrency = costBySession.get(sessionId) ?? {};
    const currencies = Object.entries(costsByCurrency);
    const cost: Cost | null =
      currencies.length === 1
        ? { currency: currencies[0]?.[0] as string, amount: currencies[0]?.[1] as number }
        : null;

    const firstAt = new Date(
      Math.min(
        turn?.first_at.getTime() ?? Number.POSITIVE_INFINITY,
        context?.first_at.getTime() ?? Number.POSITIVE_INFINITY,
      ),
    );
    const lastAt = new Date(
      Math.max(turn?.last_at.getTime() ?? 0, context?.last_at.getTime() ?? 0),
    );

    return {
      sessionId,
      agentId: (turn?.agent_id ?? context?.agent_id) as string,
      agentName: turn?.agent_name ?? context?.agent_name ?? null,
      label: turn?.label ?? context?.label ?? null,
      model: turn?.model ?? context?.model ?? null,
      harness: turn?.harness ?? context?.harness ?? null,
      vendor: turn?.vendor ?? context?.vendor ?? null,
      effort: turn?.effort ?? context?.effort ?? null,
      firstAt: firstAt.toISOString(),
      lastAt: lastAt.toISOString(),
      turnsCount: turn?.turns ?? 0,
      reportingTurns: turn?.reporting_turns ?? 0,
      ...tokenTotals(turn),
      cacheHitRate: hitRate(turn?.cached_read_tokens, turn?.prompt_tokens),
      contextUsed,
      contextSize: num(context?.context_size),
      contexts: windowsBySession.get(sessionId) ?? 1,
      peakContextPercent: num(context?.peak_percent),
      peakEverContextPercent: num(peakBySession.get(sessionId)),
      cost,
      costsByCurrency,
      hasUsage: (turn?.reporting_turns ?? 0) > 0 || contextUsed !== null,
      latency: {
        turns: turn?.finished ?? 0,
        medianMs: roundedOrNull(turn?.median_ms),
        slowestMs: num(turn?.slowest_ms),
        medianFirstChunkMs: roundedOrNull(turn?.median_first_chunk_ms),
        toolCalls: turn?.tool_calls ?? 0,
        errors: turn?.errors ?? 0,
        medianModelMs: roundedOrNull(turn?.median_model_ms),
        permissionWaitMs: turn?.permission_wait_ms ?? 0,
        permissionRequests: turn?.permission_requests ?? 0,
        medianOutputTokensPerSecond: num(turn?.median_tps),
      },
    };
  });

  sessions.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  return { sessions: sessions.slice(0, limit), totals: await sessionTotals(db, filters) };
}

/**
 * Everything matching the filters, added up in the database. The list above is cut off at its
 * limit, so totals summed from it would quietly leave the older sessions out.
 */
async function sessionTotals(db: Queryable, filters: Filters): Promise<SessionTotals> {
  const spendWhere = buildWhere(["turn", "agent_turn"], filters);
  const spend = await db.query(
    `SELECT count(*) FILTER (WHERE kind = 'turn')::int AS turns,
            coalesce(sum(tool_calls) FILTER (WHERE kind = 'turn'), 0)::int AS tool_calls,
            count(error) FILTER (WHERE kind = 'turn')::int AS errors,
            ${TOKEN_SUMS}
       FROM observability_spend
       ${spendWhere.sql}`,
    spendWhere.params,
  );
  const allWhere = buildWhere(["turn", "agent_turn", "context"], filters);
  const sessions = await db.query(
    `SELECT count(DISTINCT session_id)::int AS sessions FROM observability_events ${allWhere.sql}`,
    allWhere.params,
  );
  const costWhere = buildWhere(["context"], filters);
  const costs = await db.query(
    `SELECT cost_currency AS currency, sum(cost_delta)::float8 AS amount
       FROM observability_cost_deltas
       ${costWhere.sql}
      GROUP BY cost_currency`,
    costWhere.params,
  );
  const row = spend.rows[0] as
    | (TokenSumRow & { turns: number; tool_calls: number; errors: number })
    | undefined;
  return {
    sessions: (sessions.rows[0] as { sessions: number } | undefined)?.sessions ?? 0,
    turns: row?.turns ?? 0,
    toolCalls: row?.tool_calls ?? 0,
    errors: row?.errors ?? 0,
    ...tokenTotals(row),
    costsByCurrency: Object.fromEntries(
      (costs.rows as Array<{ currency: string; amount: number }>).map((r) => [
        r.currency,
        Number(r.amount),
      ]),
    ),
  };
}
