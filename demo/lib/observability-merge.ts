import type { Cost, Usage, UsageUpdate } from "@agentclientprotocol/sdk";
import type { ChildTurnView, SessionRollup, TurnView } from "../../backend/src/contract.ts";
import { MAX_TURN_TIMINGS } from "../../src/state/timing.js";
import type { TurnTiming, TurnUsage } from "../../src/state/types.js";
import { MAX_TURN_USAGES } from "../../src/state/usage.js";
import type { Session } from "./agents.js";
import type { ObservabilityEventRow } from "./observability-events.js";
import { contextPercent, type SessionAggregates } from "./usage.js";

/**
 * Where the dashboards get their numbers when there are two sources: the database, which has
 * everything ever saved, and this tab, which has what has happened since it loaded plus
 * whatever the reporter has not delivered yet. Nothing here fetches or renders.
 */

const ms = (iso: string | null): number | null => {
  if (iso === null) return null;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? null : parsed;
};

/** The context-window reading a rollup implies, in the shape the sheet and cards already take. */
export function usageUpdateFrom(
  contextUsed: number | null,
  contextSize: number | null,
  cost: Cost | null,
): UsageUpdate | null {
  if (contextUsed === null || contextSize === null) return null;
  return { used: contextUsed, size: contextSize, ...(cost ? { cost } : {}) } as UsageUpdate;
}

// ---------------------------------------------------------------------------
// Dashboard: session rollups
// ---------------------------------------------------------------------------

/** A server rollup as the row the dashboard's session table already renders. */
export function aggregateFromRollup(
  rollup: SessionRollup,
  titleOf: (sessionId: string) => string | undefined = () => undefined,
): SessionAggregates {
  const usage = usageUpdateFrom(rollup.contextUsed, rollup.contextSize, rollup.cost);
  return {
    sessionId: rollup.sessionId,
    agentId: rollup.agentId,
    agentName: rollup.agentName ?? undefined,
    title: titleOf(rollup.sessionId) ?? rollup.label ?? undefined,
    turnsCount: rollup.turnsCount,
    inputTokens: rollup.inputTokens,
    outputTokens: rollup.outputTokens,
    thoughtTokens: rollup.thoughtTokens,
    cachedReadTokens: rollup.cachedReadTokens,
    cachedWriteTokens: rollup.cachedWriteTokens,
    totalTokens: rollup.totalTokens,
    contextUsed: rollup.contextUsed ?? undefined,
    contextSize: rollup.contextSize ?? undefined,
    contextPercent: contextPercent(usage),
    cost: rollup.cost,
    hasUsage: rollup.hasUsage,
    latency: { ...rollup.latency },
    promptTokens: rollup.promptTokens,
    reportedTotalTokens: rollup.reportedTotalTokens,
    paidTokens: rollup.paidTokens,
    zeroCostTokens: rollup.zeroCostTokens,
    unreportedCostTokens: rollup.unreportedCostTokens,
    partialTurns: rollup.partialTurns,
    contexts: rollup.contexts,
    peakContextPercent: rollup.peakContextPercent,
    harness: rollup.harness ?? undefined,
    vendor: rollup.vendor,
    model: rollup.model,
    effort: rollup.effort,
  };
}

/**
 * The prompt tokens a row adds, by the rule of observability_spend (migration 006): input
 * excludes the cache for every vendor, codex's included, so the prompt is all three.
 */
export function promptTokensOf(row: {
  input: number;
  cachedRead: number;
  cachedWrite: number;
}): number {
  return row.input + row.cachedRead + row.cachedWrite;
}

/**
 * Whether an agent counts thinking inside its output tokens, the rule of the backend's
 * `thoughtInOutputOf` (backend/src/dimensions.ts): only OpenCode keeps them beside it.
 */
export function thoughtInOutputOf(agentId: string): boolean {
  return agentId !== "opencode";
}

/**
 * A row's total, by the rule of `observability_total_tokens` (migration 013): worked out from
 * the parts, the same way for every agent, because agents disagree on what their own total
 * counts. A row with a total and no parts keeps that total; null when nothing was reported.
 */
export function totalTokensOf(row: {
  input: number | null;
  output: number | null;
  thought: number | null;
  cachedRead: number | null;
  cachedWrite: number | null;
  thoughtInOutput: boolean;
  reported: number | null;
}): number | null {
  if (
    row.input === null &&
    row.output === null &&
    row.cachedRead === null &&
    row.cachedWrite === null
  ) {
    return row.reported;
  }
  return (
    (row.input ?? 0) +
    (row.output ?? 0) +
    (row.cachedRead ?? 0) +
    (row.cachedWrite ?? 0) +
    (row.thoughtInOutput ? 0 : (row.thought ?? 0))
  );
}

/** `totalTokensOf` for a row on its way to the backend. */
export function rowTotalTokens(row: ObservabilityEventRow): number | null {
  return totalTokensOf({
    input: row.input_tokens,
    output: row.output_tokens,
    thought: row.thought_tokens,
    cachedRead: row.cached_read_tokens,
    cachedWrite: row.cached_write_tokens,
    thoughtInOutput: row.thought_in_output ?? thoughtInOutputOf(row.agent_id),
    reported: row.total_tokens,
  });
}

function emptyAggregate(
  sessionId: string,
  agentId: string | undefined,
  agentName: string | undefined,
  title: string | undefined,
): SessionAggregates {
  return {
    sessionId,
    agentId,
    agentName,
    title,
    turnsCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    totalTokens: 0,
    contextPercent: null,
    hasUsage: false,
    latency: {
      turns: 0,
      medianMs: null,
      slowestMs: null,
      medianFirstChunkMs: null,
      toolCalls: 0,
      errors: 0,
    },
  };
}

export interface OverlayFilters {
  agentId?: string;
  model?: string;
}

/**
 * Adds the rows the reporter has not delivered yet to the database's rollups, so a turn that just
 * finished shows up now rather than after the next flush and refetch.
 *
 * Medians cannot be updated from one more sample without the rest of them, so a pending turn
 * moves the counts, tokens, slowest and tool totals exactly but leaves an existing median alone
 * until the refetch replaces it (within seconds). A session with no finished turns yet takes the
 * pending turn's own numbers, which is exact.
 *
 * Child contexts: an `agent_turn` inside its parent's figures (a team member) is skipped, since
 * its turn already holds its tokens; one that is not (a factory agent) adds its tokens to the
 * session. A child's window snapshot is not the session's window, so it is left out here.
 */
export function overlayPending(
  aggregates: SessionAggregates[],
  rows: ObservabilityEventRow[],
  filters: OverlayFilters = {},
  titleOf: (sessionId: string) => string | undefined = () => undefined,
): SessionAggregates[] {
  if (rows.length === 0) return aggregates;

  const bySession = new Map(
    aggregates.map((a) => [a.sessionId, { ...a, latency: { ...a.latency } }]),
  );
  const ordered = [...rows].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));

  for (const row of ordered) {
    if (row.kind === "agent_turn" && row.included_in_parent) continue;
    if (row.kind === "context" && row.context_id !== row.session_id) continue;
    if (filters.agentId && row.agent_id !== filters.agentId) continue;
    if (filters.model && row.model !== filters.model) continue;

    const agg =
      bySession.get(row.session_id) ??
      emptyAggregate(
        row.session_id,
        row.agent_id,
        row.agent_name ?? undefined,
        titleOf(row.session_id),
      );
    bySession.set(row.session_id, agg);

    if (row.kind === "turn" || row.kind === "agent_turn") {
      // A running total says what the turn used only next to the one before it, which the
      // database has and this tab does not: its tokens are counted once the row is saved
      const counted = row.usage_scope !== "session_cumulative";
      if (counted) {
        agg.inputTokens += row.input_tokens ?? 0;
        agg.outputTokens += row.output_tokens ?? 0;
        agg.thoughtTokens += row.thought_tokens ?? 0;
        agg.cachedReadTokens += row.cached_read_tokens ?? 0;
        agg.cachedWriteTokens += row.cached_write_tokens ?? 0;
        agg.totalTokens += rowTotalTokens(row) ?? 0;
      }
      if (row.total_tokens !== null) agg.hasUsage = true;
      // A session the server has never seen has no server figure to add to; the tab works it out
      if (counted && agg.promptTokens !== undefined) {
        agg.promptTokens += promptTokensOf({
          input: row.input_tokens ?? 0,
          cachedRead: row.cached_read_tokens ?? 0,
          cachedWrite: row.cached_write_tokens ?? 0,
        });
      }
      if (row.kind === "agent_turn") continue;

      agg.turnsCount += 1;
      const latency = agg.latency;
      if (row.duration_ms !== null) {
        if (latency.turns === 0) latency.medianMs = row.duration_ms;
        latency.turns += 1;
        latency.slowestMs = Math.max(latency.slowestMs ?? 0, row.duration_ms);
      }
      if (row.first_chunk_ms !== null && latency.medianFirstChunkMs === null) {
        latency.medianFirstChunkMs = row.first_chunk_ms;
      }
      latency.toolCalls += row.tool_calls ?? 0;
      if (row.error !== null) latency.errors += 1;
    } else {
      // A context row is newer than anything the database has: pending rows always are
      agg.contextUsed = row.context_used ?? undefined;
      agg.contextSize = row.context_size ?? undefined;
      agg.contextPercent = contextPercent(
        row.context_used !== null && row.context_size !== null
          ? ({ used: row.context_used, size: row.context_size } as UsageUpdate)
          : null,
      );
      if (row.cost_amount !== null && row.cost_currency !== null) {
        agg.cost = { amount: row.cost_amount, currency: row.cost_currency };
      }
      agg.hasUsage = true;
    }
  }
  return [...bySession.values()];
}

/**
 * Sessions the demo lists that have produced nothing yet (a resumed session, a fresh one) still
 * get a row, as they always did. A filter that the demo's list cannot answer (it knows no model)
 * leaves them out rather than showing rows that do not belong.
 */
export function withKnownSessions(
  aggregates: SessionAggregates[],
  sessions: Session[],
  filters: OverlayFilters = {},
): SessionAggregates[] {
  if (filters.model) return aggregates;
  const present = new Set(aggregates.map((a) => a.sessionId));
  const missing = sessions
    .filter((s) => !present.has(s.id) && (!filters.agentId || s.agentId === filters.agentId))
    .map((s) => emptyAggregate(s.id, s.agentId, s.agentName, s.title));
  return missing.length === 0 ? aggregates : [...aggregates, ...missing];
}

// ---------------------------------------------------------------------------
// One session: history and the live tab, joined by turn id
// ---------------------------------------------------------------------------

function timingFromTurn(turn: TurnView): TurnTiming {
  const occurred = ms(turn.occurredAt) ?? 0;
  const timing: TurnTiming = {
    id: turn.id,
    startedAt: ms(turn.startedAt) ?? occurred,
    toolCalls: turn.toolCalls ?? 0,
  };
  const endedAt = ms(turn.endedAt);
  if (endedAt !== null) timing.endedAt = endedAt;
  if (turn.durationMs !== null) timing.durationMs = turn.durationMs;
  if (turn.firstChunkMs !== null) timing.firstChunkMs = turn.firstChunkMs;
  if (turn.stopReason !== null) timing.stopReason = turn.stopReason as TurnTiming["stopReason"];
  if (turn.error !== null) timing.error = turn.error;
  if (turn.interrupted) timing.interrupted = true;
  return timing;
}

/** null when the agent reported no tokens for the turn: an absent report is not a zero. */
function usageFromTurn(turn: TurnView): TurnUsage | null {
  if (turn.totalTokens === null) return null;
  const usage: Usage = {
    inputTokens: turn.inputTokens ?? 0,
    outputTokens: turn.outputTokens ?? 0,
    totalTokens: turn.totalTokens,
  };
  if (turn.thoughtTokens !== null) usage.thoughtTokens = turn.thoughtTokens;
  if (turn.cachedReadTokens !== null) usage.cachedReadTokens = turn.cachedReadTokens;
  if (turn.cachedWriteTokens !== null) usage.cachedWriteTokens = turn.cachedWriteTokens;
  return {
    id: turn.id,
    timestamp: ms(turn.occurredAt) ?? 0,
    usage,
    stopReason: turn.stopReason as TurnUsage["stopReason"],
  };
}

/** Everything by id, the second list winning: live data is at least as fresh as history. */
function unionById<T extends { id: string }>(history: T[], live: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of history) byId.set(item.id, item);
  for (const item of live) byId.set(item.id, item);
  return [...byId.values()];
}

export interface LiveSession {
  sessionUsage: UsageUpdate | null;
  turnUsages: TurnUsage[];
  turnTimings: TurnTiming[];
}

export interface SessionHistory {
  turns: TurnView[];
  rollup: SessionRollup | null;
}

/**
 * One session as the sheet wants it: the database's history joined with this tab's live store.
 *
 * Both name a turn by the same id (the library gives usage and timing the id of the turn that
 * produced them, and that id is the database key), so a turn the tab has seen and the database
 * has saved is one turn, not two, with no need to know what the reporter has delivered. After a
 * reload the live store is empty and history alone fills the sheet.
 */
export function mergeSessionView(history: SessionHistory | null, live: LiveSession): LiveSession {
  if (!history) return live;

  const turnTimings = unionById(history.turns.map(timingFromTurn), live.turnTimings)
    .sort((a, b) => a.startedAt - b.startedAt)
    .slice(-MAX_TURN_TIMINGS);

  const historicUsages = history.turns.flatMap((turn) => {
    const usage = usageFromTurn(turn);
    return usage ? [usage] : [];
  });
  const turnUsages = unionById(historicUsages, live.turnUsages)
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-MAX_TURN_USAGES);

  const stored = history.rollup
    ? usageUpdateFrom(history.rollup.contextUsed, history.rollup.contextSize, history.rollup.cost)
    : null;
  return { sessionUsage: live.sessionUsage ?? stored, turnUsages, turnTimings };
}

// ---------------------------------------------------------------------------
// Turn inspector rows
// ---------------------------------------------------------------------------

export interface TurnRow {
  id: string;
  timestamp: number;
  durationMs: number | null;
  toolCalls: number | null;
  /** null when the agent reported no tokens for this turn */
  usage: Usage | null;
  stopReason: string | null;
  error: string | null;
  interrupted: boolean;
  /** An Agents Teams turn's members. Their tokens are inside `usage`, not extra. */
  children: ChildTurnView[];
  /** What the database knows about the turn beyond its tokens; absent until it is saved */
  detail?: TurnRowDetail;
}

/** A saved turn's cost, what its counts cover, and how its time was spent. */
export type TurnRowDetail = Pick<
  TurnView,
  | "partial"
  | "usageScope"
  | "usageSource"
  | "modelExact"
  | "modelCalls"
  | "costState"
  | "costs"
  | "modelMs"
  | "permissionWaitMs"
  | "permissionRequests"
  | "outputTokensPerSecond"
>;

export function detailsByTurn(turns: TurnView[]): Record<string, TurnRowDetail> {
  const byTurn: Record<string, TurnRowDetail> = {};
  for (const turn of turns) {
    byTurn[turn.id] = {
      partial: turn.partial,
      usageScope: turn.usageScope,
      usageSource: turn.usageSource,
      modelExact: turn.modelExact,
      modelCalls: turn.modelCalls,
      costState: turn.costState,
      costs: turn.costs,
      modelMs: turn.modelMs,
      permissionWaitMs: turn.permissionWaitMs,
      permissionRequests: turn.permissionRequests,
      outputTokensPerSecond: turn.outputTokensPerSecond,
    };
  }
  return byTurn;
}

/**
 * A row per turn, whether or not the agent reported tokens. The inspector used to list only turns
 * with usage, which left an agent that reports none (opencode) with an empty table beside a
 * session that plainly had turns.
 */
export function turnRows(
  turnUsages: TurnUsage[],
  turnTimings: TurnTiming[],
  children: Record<string, ChildTurnView[]> = {},
  details: Record<string, TurnRowDetail> = {},
): TurnRow[] {
  const usageById = new Map(turnUsages.map((u) => [u.id, u]));
  const seen = new Set<string>();
  const rows: TurnRow[] = [];

  for (const timing of turnTimings) {
    const usage = usageById.get(timing.id);
    seen.add(timing.id);
    rows.push({
      id: timing.id,
      timestamp: timing.startedAt,
      durationMs: timing.durationMs ?? null,
      toolCalls: timing.toolCalls,
      usage: usage?.usage ?? null,
      stopReason: timing.stopReason ?? usage?.stopReason ?? null,
      error: timing.error ?? null,
      interrupted: timing.interrupted ?? false,
      children: children[timing.id] ?? [],
      detail: details[timing.id],
    });
  }
  // Usage with no timing to pair it with (an id that was never a turn): still worth showing
  for (const usage of turnUsages) {
    if (seen.has(usage.id)) continue;
    rows.push({
      id: usage.id,
      timestamp: usage.timestamp,
      durationMs: null,
      toolCalls: null,
      usage: usage.usage,
      stopReason: usage.stopReason ?? null,
      error: null,
      interrupted: false,
      children: children[usage.id] ?? [],
      detail: details[usage.id],
    });
  }
  return rows.sort((a, b) => a.timestamp - b.timestamp);
}

/** A team turn's members by the id of the turn they belong to, for the inspector's sub-rows. */
export function childrenByTurn(turns: TurnView[]): Record<string, ChildTurnView[]> {
  const byTurn: Record<string, ChildTurnView[]> = {};
  for (const turn of turns) {
    if (turn.children.length > 0) byTurn[turn.id] = turn.children;
  }
  return byTurn;
}
