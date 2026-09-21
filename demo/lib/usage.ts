import type { Cost, UsageUpdate } from "@agentclientprotocol/sdk";
import { type LatencyStats, latencyStats } from "../../src/state/timing.js";
import type { SessionId, TurnTiming, TurnUsage } from "../../src/state/types.js";
import type { Session } from "./agents.js";

// Re-exported so UI code keeps one import site; the bridges import them directly, because
// this module pulls src/ at runtime and they cannot.
export { formatDuration, TIMING_META_KEY, type TimingMeta, timingMeta } from "./timing-meta.js";

/**
 * Token, context and cost arithmetic for the observability views.
 *
 * The sheet and the dashboard each grew their own copy of this, and the copies had already
 * drifted — two token formatters, two cost formatters, two turn reducers. Keeping it here
 * means one behaviour and, since `demo/**` is outside the coverage gate, one place that is
 * actually tested.
 *
 * Everything is defensive about numbers. `PromptResponse.usage` is `@experimental` in the ACP
 * SDK and, unlike `usage_update`, never runs through zod on the client path, so a field typed
 * `number` can arrive as anything. An unguarded `+` would turn one bad turn into a `NaN` that
 * swallows every total downstream.
 */

/** A token count that can be added to, whatever the agent actually sent. */
function finite(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function formatTokenCount(count: number): string {
  const n = finite(count);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

/**
 * `null` when the agent reported no cost, so callers can say so rather than render a
 * confident `$0.0000` that means "unknown".
 */
export function formatCost(cost: Cost | null | undefined): string | null {
  if (!cost || typeof cost.amount !== "number" || !Number.isFinite(cost.amount)) return null;
  const currency = cost.currency || "USD";
  const amount = cost.amount.toFixed(4);
  return currency === "USD" ? `$${amount}` : `${amount} ${currency}`;
}

/** "just now", "12s ago", "3m ago": how long since something happened, for a freshness label. */
export function formatAgo(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.floor(minutes / 60)}h ago`;
}

export function formatTimestamp(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

// ---------------------------------------------------------------------------
// Context window
// ---------------------------------------------------------------------------

/**
 * Percentage of the context window in use, or `null` when it cannot be known. agy reports
 * token counts with no window at all, so `size` of 0 is a real case, not a defensive
 * flourish — dividing by it is what produced `Infinity%` in the card.
 */
export function contextPercent(usage: UsageUpdate | null | undefined): number | null {
  if (!usage) return null;
  const used = finite(usage.used);
  const size = finite(usage.size);
  if (size <= 0) return null;
  return Math.round((used / size) * 100);
}

export type ContextLevel = "ok" | "warn" | "critical";

/** The thresholds the sheet already used, shared so the badge, card and table agree. */
export function contextLevel(percent: number): ContextLevel {
  if (percent >= 80) return "critical";
  if (percent >= 60) return "warn";
  return "ok";
}

// ---------------------------------------------------------------------------
// Turn aggregation
// ---------------------------------------------------------------------------

export interface AggregatedUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
  totalTokens: number;
}

const EMPTY_USAGE: AggregatedUsage = {
  inputTokens: 0,
  outputTokens: 0,
  thoughtTokens: 0,
  cachedReadTokens: 0,
  cachedWriteTokens: 0,
  totalTokens: 0,
};

/**
 * Sums a session's turns. Both agents that report usage today reset their tally per turn —
 * claude-agent-acp clears `accumulatedUsage` on turn activation, agy reports per result — so
 * adding them up is right, even though the SDK's own field docs say "across all turns".
 */
export function aggregateTurnUsages(turns: TurnUsage[]): AggregatedUsage {
  return turns.reduce<AggregatedUsage>(
    (acc, turn) => ({
      inputTokens: acc.inputTokens + finite(turn.usage?.inputTokens),
      outputTokens: acc.outputTokens + finite(turn.usage?.outputTokens),
      thoughtTokens: acc.thoughtTokens + finite(turn.usage?.thoughtTokens),
      cachedReadTokens: acc.cachedReadTokens + finite(turn.usage?.cachedReadTokens),
      cachedWriteTokens: acc.cachedWriteTokens + finite(turn.usage?.cachedWriteTokens),
      totalTokens: acc.totalTokens + finite(turn.usage?.totalTokens),
    }),
    { ...EMPTY_USAGE },
  );
}

// ---------------------------------------------------------------------------
// Per-session and global rollups
// ---------------------------------------------------------------------------

export interface SessionAggregates extends AggregatedUsage {
  sessionId: string;
  agentId?: string;
  agentName?: string;
  title?: string;
  turnsCount: number;
  contextUsed?: number;
  contextSize?: number;
  /** Percentage of the window in use, or `null` when the agent reports no window */
  contextPercent: number | null;
  cost?: Cost | null;
  /** True once the session has produced any usage at all */
  hasUsage: boolean;
  /** Client-side timing, which every agent has whether or not it reports tokens */
  latency: LatencyStats;
}

/**
 * One row per session known to the demo *or* to the usage store. A session can appear in only
 * one of them: the store outlives the demo's list after a reconnect, and a resumed session
 * arrives in the list before it has reported anything.
 */
export function sessionAggregates(
  sessions: Session[],
  sessionUsage: Record<SessionId, UsageUpdate | null>,
  turnUsages: Record<SessionId, TurnUsage[]>,
  turnTimings: Record<SessionId, TurnTiming[]> = {},
): SessionAggregates[] {
  const ids = new Set([
    ...sessions.map((s) => s.id),
    ...Object.keys(sessionUsage),
    ...Object.keys(turnUsages),
    ...Object.keys(turnTimings),
  ]);

  return [...ids].map((id) => {
    const meta = sessions.find((s) => s.id === id);
    const usage = sessionUsage[id as SessionId];
    const turns = turnUsages[id as SessionId] ?? [];
    const totals = aggregateTurnUsages(turns);

    return {
      ...totals,
      sessionId: id,
      agentId: meta?.agentId,
      agentName: meta?.agentName,
      title: meta?.title,
      turnsCount: turns.length,
      contextUsed: usage?.used,
      contextSize: usage?.size,
      contextPercent: contextPercent(usage),
      cost: usage?.cost,
      hasUsage: turns.length > 0 || usage != null,
      latency: latencyStats(turnTimings[id as SessionId] ?? []),
    };
  });
}

export interface GlobalMetrics extends AggregatedUsage {
  /** Summed per currency — adding USD to EUR would be a number that means nothing */
  costsByCurrency: Record<string, number>;
  /** The single total when every session reported one currency, `null` when they disagree */
  totalCost: Cost | null;
  /** The fullest context window seen, or `null` when no agent reported one */
  maxContextPercent: number | null;
  /** Share of input that came from cache, 0-100 */
  cacheEfficiency: number;
  activeSessionsCount: number;
  /** Median turn latency across every session that has finished one */
  medianLatencyMs: number | null;
  toolCalls: number;
  errors: number;
}

export function globalMetrics(stats: SessionAggregates[]): GlobalMetrics {
  const totals = { ...EMPTY_USAGE };
  const costsByCurrency: Record<string, number> = {};
  let maxContextPercent: number | null = null;
  let activeSessionsCount = 0;

  for (const s of stats) {
    totals.inputTokens += s.inputTokens;
    totals.outputTokens += s.outputTokens;
    totals.thoughtTokens += s.thoughtTokens;
    totals.cachedReadTokens += s.cachedReadTokens;
    totals.cachedWriteTokens += s.cachedWriteTokens;
    totals.totalTokens += s.totalTokens;

    if (s.cost && Number.isFinite(s.cost.amount)) {
      const currency = s.cost.currency || "USD";
      costsByCurrency[currency] = (costsByCurrency[currency] ?? 0) + s.cost.amount;
    }

    if (s.contextPercent !== null) {
      maxContextPercent = Math.max(maxContextPercent ?? 0, s.contextPercent);
    }

    if (s.hasUsage || s.latency.turns > 0) activeSessionsCount += 1;
  }

  // Median of medians, not of every turn: a chatty session should not outvote a quiet one.
  const sessionMedians = stats.flatMap((s) =>
    s.latency.medianMs === null ? [] : [s.latency.medianMs],
  );
  sessionMedians.sort((a, b) => a - b);
  const medianLatencyMs =
    sessionMedians.length === 0
      ? null
      : (sessionMedians[Math.floor((sessionMedians.length - 1) / 2)] as number);

  const currencies = Object.keys(costsByCurrency);
  const soleCurrency = currencies.length === 1 ? currencies[0] : undefined;

  const cacheInput = totals.inputTokens + totals.cachedReadTokens;

  return {
    ...totals,
    costsByCurrency,
    totalCost:
      soleCurrency !== undefined
        ? { amount: costsByCurrency[soleCurrency] as number, currency: soleCurrency }
        : null,
    maxContextPercent,
    cacheEfficiency: cacheInput > 0 ? Math.round((totals.cachedReadTokens / cacheInput) * 100) : 0,
    activeSessionsCount,
    medianLatencyMs,
    toolCalls: stats.reduce((sum, s) => sum + s.latency.toolCalls, 0),
    errors: stats.reduce((sum, s) => sum + s.latency.errors, 0),
  };
}

// ---------------------------------------------------------------------------
// What the agent is actually telling us
// ---------------------------------------------------------------------------

/**
 * How much of a session's usage the agent reports. ACP has no capability flag for this, so
 * "nothing to show" and "this agent never reports anything" look identical in the store —
 * and only one of them is worth waiting for.
 *
 * Of the agents the demo ships with: Claude Code reports both tokens and a context window,
 * agy reports tokens with no window, and opencode reports neither.
 */
export type UsageReporting =
  | "waiting" /** nothing has happened in this session yet */
  | "silent" /** the session has run, and the agent reported no usage at all */
  | "tokens" /** tokens, but no context window to measure them against */
  | "full"; /** tokens and a context window */

export function usageReporting(
  hasActivity: boolean,
  stats: { contextPercent: number | null; hasUsage: boolean },
): UsageReporting {
  if (!stats.hasUsage) return hasActivity ? "silent" : "waiting";
  return stats.contextPercent === null ? "tokens" : "full";
}
