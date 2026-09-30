import type { ChildTurnView, Cost, TokenColumns, TurnsResponse, TurnView } from "../contract.ts";
import type { Queryable } from "../db.ts";
import { buildWhere, type Filters, num } from "./common.ts";

interface EventRow {
  id: string;
  session_id: string;
  agent_id: string;
  agent_name: string | null;
  model: string | null;
  effort: string | null;
  vendor: string | null;
  context_id: string;
  context_label: string | null;
  occurred_at: Date;
  parent_id: string | null;
  input_tokens: string | null;
  output_tokens: string | null;
  thought_tokens: string | null;
  cached_read_tokens: string | null;
  cached_write_tokens: string | null;
  total_tokens: string | null;
  started_at: Date | null;
  ended_at: Date | null;
  duration_ms: number | null;
  first_chunk_ms: number | null;
  tool_calls: number | null;
  stop_reason: string | null;
  error: string | null;
  interrupted: boolean | null;
  attributes: Record<string, unknown>;
}

const COLUMNS = `id, session_id, agent_id, agent_name, model, effort, vendor, context_id,
  context_label, occurred_at, parent_id,
  input_tokens, output_tokens, thought_tokens, cached_read_tokens, cached_write_tokens, total_tokens,
  started_at, ended_at, duration_ms, first_chunk_ms, tool_calls, stop_reason, error, interrupted,
  attributes`;

const tokens = (row: EventRow): TokenColumns => ({
  inputTokens: num(row.input_tokens),
  outputTokens: num(row.output_tokens),
  thoughtTokens: num(row.thought_tokens),
  cachedReadTokens: num(row.cached_read_tokens),
  cachedWriteTokens: num(row.cached_write_tokens),
  totalTokens: num(row.total_tokens),
});

/** The cursor is opaque to callers: the last row's (occurred_at, id), which orders the pages. */
export function encodeCursor(occurredAt: Date, id: string): string {
  return Buffer.from(JSON.stringify([occurredAt.toISOString(), id])).toString("base64url");
}

export function decodeCursor(cursor: string): { occurredAt: string; id: string } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      Array.isArray(parsed) &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string" &&
      !Number.isNaN(Date.parse(parsed[0]))
    ) {
      return { occurredAt: parsed[0], id: parsed[1] };
    }
  } catch {}
  return null;
}

/**
 * Turns newest first, keyset-paginated so a page stays correct while new turns arrive, each with
 * the Agents Teams members that belong to it. `occurred_at` comes from a JS Date, so it is
 * millisecond-exact and the (occurred_at, id) pair orders rows without ties.
 */
export async function listTurns(
  db: Queryable,
  filters: Filters,
  limit: number,
  cursor: { occurredAt: string; id: string } | null,
): Promise<TurnsResponse> {
  const where = buildWhere(["turn"], filters);
  const params = [...where.params];
  let sql = where.sql;
  if (cursor) {
    params.push(cursor.occurredAt, cursor.id);
    sql += ` AND (occurred_at, id) < ($${params.length - 1}, $${params.length})`;
  }
  params.push(limit + 1);

  const result = await db.query(
    `SELECT ${COLUMNS} FROM observability_events ${sql}
      ORDER BY occurred_at DESC, id DESC LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows as EventRow[];
  const page = rows.slice(0, limit);

  const children = new Map<string, ChildTurnView[]>();
  if (page.length > 0) {
    const members = await db.query(
      `SELECT ${COLUMNS} FROM observability_events
        WHERE kind = 'agent_turn' AND parent_id = ANY($1) ORDER BY id`,
      [page.map((row) => row.id)],
    );
    const memberRows = members.rows as EventRow[];
    // A member's snapshot is minted as `${memberTurnId}:ctx`; its delta is what the turn cost it
    const costs = await db.query(
      `SELECT id, cost_delta::float8 AS amount, cost_currency AS currency
         FROM observability_context_cost_deltas WHERE id = ANY($1)`,
      [memberRows.map((row) => `${row.id}:ctx`)],
    );
    const costById = new Map<string, Cost>(
      (costs.rows as Array<{ id: string; amount: number; currency: string }>).map((row) => [
        row.id,
        { amount: Number(row.amount), currency: row.currency },
      ]),
    );
    for (const row of memberRows) {
      const list = children.get(row.parent_id as string) ?? [];
      list.push({
        id: row.id,
        agentId: row.agent_id,
        agentName: row.agent_name,
        model: row.model,
        effort: row.effort,
        vendor: row.vendor,
        contextId: row.context_id,
        contextLabel: row.context_label,
        costDelta: costById.get(`${row.id}:ctx`) ?? null,
        attributes: row.attributes,
        ...tokens(row),
      });
      children.set(row.parent_id as string, list);
    }
  }

  const turns: TurnView[] = page.map((row) => ({
    id: row.id,
    sessionId: row.session_id,
    agentId: row.agent_id,
    agentName: row.agent_name,
    model: row.model,
    occurredAt: row.occurred_at.toISOString(),
    startedAt: row.started_at?.toISOString() ?? null,
    endedAt: row.ended_at?.toISOString() ?? null,
    durationMs: row.duration_ms,
    firstChunkMs: row.first_chunk_ms,
    toolCalls: row.tool_calls,
    stopReason: row.stop_reason,
    error: row.error,
    interrupted: row.interrupted ?? false,
    attributes: row.attributes,
    children: children.get(row.id) ?? [],
    ...tokens(row),
  }));

  const last = page[page.length - 1];
  return {
    turns,
    nextCursor: rows.length > limit && last ? encodeCursor(last.occurred_at, last.id) : null,
  };
}
