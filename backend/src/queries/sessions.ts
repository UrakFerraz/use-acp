import type { Cost, SessionRollup, SessionsResponse } from "../contract.ts";
import type { Queryable } from "../db.ts";
import { buildWhere, type Filters, num, roundedOrNull } from "./common.ts";

interface TurnRow {
  session_id: string;
  agent_id: string;
  agent_name: string | null;
  model: string | null;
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
  finished: number;
  median_ms: number | null;
  slowest_ms: number | null;
  median_first_chunk_ms: number | null;
  first_at: Date;
  last_at: Date;
}

interface ContextRow {
  session_id: string;
  agent_id: string;
  agent_name: string | null;
  model: string | null;
  context_used: string | null;
  context_size: string | null;
  occurred_at: Date;
}

interface CostRow {
  session_id: string;
  cost_amount: string;
  cost_currency: string;
}

/**
 * One row per session, in the shape of the dashboard's `SessionAggregates`, so the existing
 * session table renders it unchanged.
 *
 * A session can have context snapshots and no turns (it was resumed, then left alone), or turns
 * and no snapshots (an agent that never sends `usage_update`), so the rows are the union of both.
 * Occupancy is the latest snapshot; cost is the latest snapshot that carries one, because the
 * streaming snapshots omit it.
 */
export async function sessionRollups(
  db: Queryable,
  filters: Filters,
  limit: number,
): Promise<SessionsResponse> {
  const turnWhere = buildWhere(["turn"], filters);
  const turns = await db.query(
    `SELECT session_id,
            (array_agg(agent_id ORDER BY occurred_at DESC))[1] AS agent_id,
            (array_agg(agent_name ORDER BY occurred_at DESC))[1] AS agent_name,
            (array_agg(model ORDER BY occurred_at DESC))[1] AS model,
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
            count(duration_ms)::int AS finished,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) AS median_ms,
            max(duration_ms) AS slowest_ms,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY first_chunk_ms) AS median_first_chunk_ms,
            min(occurred_at) AS first_at,
            max(occurred_at) AS last_at
       FROM observability_events
       ${turnWhere.sql}
      GROUP BY session_id`,
    turnWhere.params,
  );

  const contextWhere = buildWhere(["context"], filters);
  const contexts = await db.query(
    `SELECT DISTINCT ON (session_id)
            session_id, agent_id, agent_name, model, context_used, context_size, occurred_at
       FROM observability_events
       ${contextWhere.sql}
      ORDER BY session_id, occurred_at DESC, id DESC`,
    contextWhere.params,
  );

  const costWhere = buildWhere(["context"], filters, ["cost_amount IS NOT NULL"]);
  const costs = await db.query(
    `SELECT DISTINCT ON (session_id) session_id, cost_amount, cost_currency
       FROM observability_events
       ${costWhere.sql}
      ORDER BY session_id, occurred_at DESC, id DESC`,
    costWhere.params,
  );

  const turnBySession = new Map((turns.rows as TurnRow[]).map((r) => [r.session_id, r]));
  const contextBySession = new Map((contexts.rows as ContextRow[]).map((r) => [r.session_id, r]));
  const costBySession = new Map<string, Cost>(
    (costs.rows as CostRow[]).map((r) => [
      r.session_id,
      { amount: Number(r.cost_amount), currency: r.cost_currency },
    ]),
  );

  const ids = new Set([...turnBySession.keys(), ...contextBySession.keys()]);
  const sessions: SessionRollup[] = [...ids].map((sessionId) => {
    const turn = turnBySession.get(sessionId);
    const context = contextBySession.get(sessionId);
    const contextUsed = num(context?.context_used);

    const firstAt = turn?.first_at ?? (context?.occurred_at as Date);
    const lastAt = new Date(
      Math.max(turn?.last_at.getTime() ?? 0, context?.occurred_at.getTime() ?? 0),
    );

    return {
      sessionId,
      agentId: (turn?.agent_id ?? context?.agent_id) as string,
      agentName: turn?.agent_name ?? context?.agent_name ?? null,
      model: turn?.model ?? context?.model ?? null,
      firstAt: firstAt.toISOString(),
      lastAt: lastAt.toISOString(),
      turnsCount: turn?.turns ?? 0,
      reportingTurns: turn?.reporting_turns ?? 0,
      inputTokens: Number(turn?.input_tokens ?? 0),
      outputTokens: Number(turn?.output_tokens ?? 0),
      thoughtTokens: Number(turn?.thought_tokens ?? 0),
      cachedReadTokens: Number(turn?.cached_read_tokens ?? 0),
      cachedWriteTokens: Number(turn?.cached_write_tokens ?? 0),
      totalTokens: Number(turn?.total_tokens ?? 0),
      contextUsed,
      contextSize: num(context?.context_size),
      cost: costBySession.get(sessionId) ?? null,
      hasUsage: (turn?.reporting_turns ?? 0) > 0 || contextUsed !== null,
      latency: {
        turns: turn?.finished ?? 0,
        medianMs: roundedOrNull(turn?.median_ms),
        slowestMs: num(turn?.slowest_ms),
        medianFirstChunkMs: roundedOrNull(turn?.median_first_chunk_ms),
        toolCalls: turn?.tool_calls ?? 0,
        errors: turn?.errors ?? 0,
      },
    };
  });

  sessions.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  return { sessions: sessions.slice(0, limit) };
}
