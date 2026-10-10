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

/** Costs kept per currency, each formatted, "·"-joined; null when there are none. */
export function formatCosts(costs: Record<string, number> | null | undefined): string | null {
  const parts = Object.entries(costs ?? {})
    .map(([currency, amount]) => formatCost({ amount, currency }))
    .filter((text): text is string => text !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** "just now", "12s ago", "3m ago": how long since something happened, for a freshness label. */
export function formatAgo(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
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
 * Sums a session's turns as this tab received them. That is right for an agent whose usage is
 * the turn's own: claude-agent-acp clears `accumulatedUsage` on turn activation, and the agy
 * bridge reports what each turn's model steps used (the agy CLI itself reports the conversation's
 * running total). It undercounts codex and opencode, whose usage is only a turn's last model
 * call. The database knows which is which and corrects for it (backend/migrations/012 and 013);
 * these sums are what the tab shows until a turn is saved.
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

/** Adds usages up kind by kind, e.g. a session's context windows into the session's own. */
export function sumUsages(usages: AggregatedUsage[]): AggregatedUsage {
  return usages.reduce<AggregatedUsage>(
    (acc, usage) => ({
      inputTokens: acc.inputTokens + finite(usage.inputTokens),
      outputTokens: acc.outputTokens + finite(usage.outputTokens),
      thoughtTokens: acc.thoughtTokens + finite(usage.thoughtTokens),
      cachedReadTokens: acc.cachedReadTokens + finite(usage.cachedReadTokens),
      cachedWriteTokens: acc.cachedWriteTokens + finite(usage.cachedWriteTokens),
      totalTokens: acc.totalTokens + finite(usage.totalTokens),
    }),
    { ...EMPTY_USAGE },
  );
}

// ---------------------------------------------------------------------------
// Tokens by kind
// ---------------------------------------------------------------------------

export type TokenKind = "input" | "cachedRead" | "cachedWrite" | "output" | "thought";

export interface TokenPart {
  kind: TokenKind;
  label: string;
  tokens: number;
  /** Of the parts' sum, 0-1; null when there are no tokens at all */
  share: number | null;
}

/**
 * A usage apart by kind of token, in the order a prompt is billed: fresh input, the cache it read
 * and wrote, then output. The parts never overlap, so they add up: input excludes the cache for
 * every agent, and thinking is a part of its own only for what an agent counted beside its output
 * (OpenCode). Thinking counted inside output stays inside it; `thoughtTokens` says how much.
 */
export function tokenParts(usage: AggregatedUsage): TokenPart[] {
  const input = finite(usage.inputTokens);
  const cachedRead = finite(usage.cachedReadTokens);
  const cachedWrite = finite(usage.cachedWriteTokens);
  const output = finite(usage.outputTokens);
  const beside = Math.min(
    finite(usage.thoughtTokens),
    Math.max(0, finite(usage.totalTokens) - input - cachedRead - cachedWrite - output),
  );
  const sum = input + cachedRead + cachedWrite + output + beside;
  const part = (kind: TokenKind, label: string, tokens: number): TokenPart => ({
    kind,
    label,
    tokens,
    share: sum > 0 ? tokens / sum : null,
  });
  return [
    part("input", "Input", input),
    part("cachedRead", "Cache read", cachedRead),
    part("cachedWrite", "Cache write", cachedWrite),
    part("output", "Output", output),
    ...(beside > 0 ? [part("thought", "Thought", beside)] : []),
  ];
}

/** "42%", and "<1%" for a share too small to round up: it is there, and 0% would say it is not. */
export function formatShare(share: number | null): string {
  if (share === null) return "—";
  const percent = Math.round(share * 100);
  return percent === 0 && share > 0 ? "<1%" : `${percent}%`;
}

/**
 * What a million tokens cost, over the tokens of the turns that were paid for. Null when there is
 * no single currency or nothing was paid: the rate of a free or unpriced turn is not zero.
 */
export function costPerMillion(
  cost: Cost | null | undefined,
  paidTokens: number | null | undefined,
): Cost | null {
  const tokens = finite(paidTokens);
  if (!cost || !Number.isFinite(cost.amount) || tokens <= 0) return null;
  return { amount: (cost.amount / tokens) * 1_000_000, currency: cost.currency };
}

/** The one cost of a per-currency sum; null when there is none or more than one currency. */
export function soleCost(costs: Record<string, number> | null | undefined): Cost | null {
  const entries = Object.entries(costs ?? {});
  if (entries.length !== 1) return null;
  const [currency, amount] = entries[0] as [string, number];
  return { amount, currency };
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
  /**
   * Client-side timing, which every agent has whether or not it reports tokens. The database adds
   * what a turn's time was spent on: the agent's own, and waiting on its owner's answers.
   */
  latency: LatencyStats & {
    medianModelMs?: number | null;
    permissionWaitMs?: number;
    permissionRequests?: number;
    medianOutputTokensPerSecond?: number | null;
  };
  /**
   * From the server: the cache hit rate's denominator (see observability_spend). Absent when the
   * numbers come from this tab alone, which works it out from the same rule.
   */
  promptTokens?: number;
  /** Context windows the session spans: its own plus team members' and factory agents' */
  contexts?: number;
  /** The fullest of those windows (each at its latest snapshot), 0-100 */
  peakContextPercent?: number | null;
  harness?: string;
  vendor?: string | null;
  /** The model and effort of the session's most recent root record */
  model?: string | null;
  effort?: string | null;
  /**
   * From the server (migration 013). `totalTokens` split by what its turns cost: something,
   * nothing, or no cost was reported; what the agents themselves called their totals; and how
   * many turns are only their last model call, which makes the totals a lower bound.
   */
  paidTokens?: number;
  zeroCostTokens?: number;
  unreportedCostTokens?: number;
  reportedTotalTokens?: number;
  partialTurns?: number;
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
  /** Context windows across the sessions (a team session has several) */
  contextsTotal: number;
  /** Of those, the ones at the critical level of `contextLevel` */
  contextsNearLimit: number;
  /** The hit rate's denominator: input plus cached reads and writes */
  promptTokens: number;
  /** Cached reads as a share of prompt tokens, 0-100; null when nothing was prompted */
  cacheHitRate: number | null;
  activeSessionsCount: number;
  /** Root turns: the prompts the sessions took */
  turns: number;
  /** Median turn latency across every session that has finished one */
  medianLatencyMs: number | null;
  /** The same without the time turns waited on their owner; null when the database has not said */
  medianModelMs: number | null;
  toolCalls: number;
  errors: number;
  /** Tokens of turns that cost nothing, something, or had no cost reported */
  zeroCostTokens: number;
  paidTokens: number;
  unreportedCostTokens: number;
  /** Turns counted only by their last model call: the token totals are at least this much */
  partialTurns: number;
}

/** The database's own totals over every session the filters match, when it sent them. */
export interface ServerTotals extends AggregatedUsage {
  sessions: number;
  turns?: number;
  promptTokens: number;
  toolCalls: number;
  errors: number;
  costsByCurrency: Record<string, number>;
  paidTokens?: number;
  zeroCostTokens?: number;
  unreportedCostTokens?: number;
  partialTurns?: number;
}

/**
 * One set of KPIs over the sessions shown. `contexts`, when the caller has every window's view,
 * counts near-limit windows exactly; without it each session counts by its fullest window.
 */
export function globalMetrics(
  stats: SessionAggregates[],
  contexts?: Array<{ percent: number | null }>,
  server?: ServerTotals | null,
): GlobalMetrics {
  const totals = { ...EMPTY_USAGE };
  let costsByCurrency: Record<string, number> = {};
  let activeSessionsCount = 0;
  let sessionWindows = 0;
  let sessionsNearLimit = 0;
  let promptTokens = 0;
  let zeroCostTokens = 0;
  let paidTokens = 0;
  let unreportedCostTokens = 0;
  let partialTurns = 0;
  let turns = 0;

  for (const s of stats) {
    turns += finite(s.turnsCount);
    totals.inputTokens += s.inputTokens;
    totals.outputTokens += s.outputTokens;
    totals.thoughtTokens += s.thoughtTokens;
    totals.cachedReadTokens += s.cachedReadTokens;
    totals.cachedWriteTokens += s.cachedWriteTokens;
    totals.totalTokens += s.totalTokens;

    promptTokens += s.promptTokens ?? s.inputTokens + s.cachedReadTokens + s.cachedWriteTokens;
    zeroCostTokens += s.zeroCostTokens ?? 0;
    paidTokens += s.paidTokens ?? 0;
    unreportedCostTokens += s.unreportedCostTokens ?? 0;
    partialTurns += s.partialTurns ?? 0;

    if (s.cost && Number.isFinite(s.cost.amount)) {
      const currency = s.cost.currency || "USD";
      costsByCurrency[currency] = (costsByCurrency[currency] ?? 0) + s.cost.amount;
    }

    const active = s.hasUsage || s.latency.turns > 0;
    if (active) activeSessionsCount += 1;
    sessionWindows += s.contexts ?? (active ? 1 : 0);
    const fullest = s.peakContextPercent ?? s.contextPercent;
    if (fullest !== null && contextLevel(fullest) === "critical") sessionsNearLimit += 1;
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

  const medians = (pick: (s: SessionAggregates) => number | null | undefined) => {
    const values = stats.flatMap((s) => {
      const value = pick(s);
      return value === null || value === undefined ? [] : [value];
    });
    values.sort((a, b) => a - b);
    return values.length === 0 ? null : (values[Math.floor((values.length - 1) / 2)] as number);
  };
  let toolCalls = stats.reduce((sum, s) => sum + s.latency.toolCalls, 0);
  let errors = stats.reduce((sum, s) => sum + s.latency.errors, 0);

  // The list is cut off at a limit: past it, sums over the list would leave the older sessions
  // out, so the database's own totals over everything the filters match are used instead
  if (server && server.sessions > stats.length) {
    totals.inputTokens = server.inputTokens;
    totals.outputTokens = server.outputTokens;
    totals.thoughtTokens = server.thoughtTokens;
    totals.cachedReadTokens = server.cachedReadTokens;
    totals.cachedWriteTokens = server.cachedWriteTokens;
    totals.totalTokens = server.totalTokens;
    promptTokens = server.promptTokens;
    costsByCurrency = { ...server.costsByCurrency };
    zeroCostTokens = server.zeroCostTokens ?? 0;
    paidTokens = server.paidTokens ?? 0;
    unreportedCostTokens = server.unreportedCostTokens ?? 0;
    partialTurns = server.partialTurns ?? 0;
    turns = server.turns ?? turns;
    toolCalls = server.toolCalls;
    errors = server.errors;
  }

  return {
    ...totals,
    costsByCurrency,
    totalCost: soleCost(costsByCurrency),
    contextsTotal: contexts ? contexts.length : sessionWindows,
    contextsNearLimit: contexts
      ? contexts.filter((c) => c.percent !== null && contextLevel(c.percent) === "critical").length
      : sessionsNearLimit,
    promptTokens,
    cacheHitRate:
      promptTokens > 0 ? Math.round((totals.cachedReadTokens / promptTokens) * 100) : null,
    activeSessionsCount,
    turns,
    medianLatencyMs,
    medianModelMs: medians((s) => s.latency.medianModelMs),
    toolCalls,
    errors,
    zeroCostTokens,
    paidTokens,
    unreportedCostTokens,
    partialTurns,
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
