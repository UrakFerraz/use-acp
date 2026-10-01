import type { ContextPoint, ContextScopeView } from "../../backend/src/contract.ts";
import type { ObservabilityEventRow } from "./observability-events.js";
import { promptTokensOf } from "./observability-merge.js";
import { type ContextLevel, contextLevel, type SessionAggregates } from "./usage.js";

/**
 * Pure logic behind the Context Explorer: context windows as a tree, their state, compactions,
 * the series the charts draw, and the rows the reporter has not delivered yet. Nothing here
 * fetches or renders.
 */

const ms = (iso: string): number => {
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
};

// ---------------------------------------------------------------------------
// Tree
// ---------------------------------------------------------------------------

export interface ContextNode {
  context: ContextScopeView;
  depth: number;
  children: ContextNode[];
}

const byFirstAt = (a: ContextScopeView, b: ContextScopeView) =>
  ms(a.firstAt) - ms(b.firstAt) || a.contextId.localeCompare(b.contextId);

/**
 * Contexts nested under the context that spawned them, children oldest first. A context whose
 * parent is not in the list (filtered out, or not saved yet) becomes a root of its own rather than
 * disappearing; roots put the main sessions first.
 */
export function buildContextTree(contexts: ContextScopeView[]): ContextNode[] {
  const ids = new Set(contexts.map((c) => c.contextId));
  const childrenOf = new Map<string, ContextScopeView[]>();
  const roots: ContextScopeView[] = [];
  for (const context of contexts) {
    const parent = context.parentContextId;
    if (parent !== null && parent !== context.contextId && ids.has(parent)) {
      childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), context]);
    } else {
      roots.push(context);
    }
  }

  const seen = new Set<string>();
  const build = (context: ContextScopeView, depth: number): ContextNode => {
    seen.add(context.contextId);
    const children = (childrenOf.get(context.contextId) ?? [])
      .filter((child) => !seen.has(child.contextId))
      .sort(byFirstAt)
      .map((child) => build(child, depth + 1));
    return { context, depth, children };
  };

  const rootOrder = (a: ContextScopeView, b: ContextScopeView) =>
    Number(b.kind === "session") - Number(a.kind === "session") || byFirstAt(a, b);
  const tree = roots.sort(rootOrder).map((root) => build(root, 0));
  // A parent cycle leaves contexts no root reaches: show them anyway, each once, as roots
  for (const context of [...contexts].sort(byFirstAt)) {
    if (!seen.has(context.contextId)) tree.push(build(context, 0));
  }
  return tree;
}

/** The tree in display order, depth first, for rendering one lane per context. */
export function flattenTree(nodes: ContextNode[]): ContextNode[] {
  return nodes.flatMap((node) => [node, ...flattenTree(node.children)]);
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export type ContextReporting = "full" | "tokens-only" | "silent";

export interface ContextState {
  /** full: a window to measure against; tokens-only: spend but no window; silent: neither */
  reporting: ContextReporting;
  percent: number | null;
  level: ContextLevel | null;
}

export function contextState(
  view: Pick<ContextScopeView, "used" | "size" | "totalTokens" | "turns">,
): ContextState {
  if (view.used !== null && view.size !== null && view.size > 0) {
    const percent = Math.round((view.used / view.size) * 100);
    return { reporting: "full", percent, level: contextLevel(percent) };
  }
  const reporting = view.totalTokens > 0 || view.used !== null ? "tokens-only" : "silent";
  return { reporting, percent: null, level: null };
}

// ---------------------------------------------------------------------------
// Series
// ---------------------------------------------------------------------------

/**
 * Whether occupancy fell from `previous` to `used` sharply enough to be a compaction: by at least
 * 20% of the window, or when no window is known, by at least 30% of what was used. The same rule
 * as the backend's `compactions` count (backend/src/queries/contexts.ts).
 */
export function isCompaction(previous: number, used: number, size: number | null): boolean {
  if (used >= previous) return false;
  const drop = previous - used;
  return size !== null && size > 0 ? drop >= 0.2 * size : drop >= 0.3 * previous;
}

/** The snapshots at which the context compacted, in order. */
export function detectCompactions(points: ContextPoint[]): ContextPoint[] {
  const found: ContextPoint[] = [];
  let previous: number | null = null;
  for (const point of points) {
    if (point.kind !== "snapshot" || point.used === null) continue;
    if (previous !== null && isCompaction(previous, point.used, point.size)) found.push(point);
    previous = point.used;
  }
  return found;
}

/**
 * At most about `maxPoints` snapshots for a sparkline. Snapshots are bucketed in order and each
 * bucket keeps its fullest point, so peaks survive and a compaction still shows as a drop into
 * the next bucket. The latest snapshot is always kept (it is what the gauge beside it shows),
 * which can make the result one longer than `maxPoints`. Buckets go by order, not by time, like
 * the charts' x axis: a session idle for days would otherwise crush its points to one edge.
 */
export function downsample(points: ContextPoint[], maxPoints: number): ContextPoint[] {
  const snapshots = points.filter((p) => p.kind === "snapshot" && p.used !== null);
  if (snapshots.length <= maxPoints || maxPoints < 1) return snapshots;

  const last = snapshots[snapshots.length - 1] as ContextPoint;
  const buckets: Array<ContextPoint | undefined> = new Array(maxPoints);
  snapshots.forEach((point, i) => {
    const index = Math.floor((i / snapshots.length) * maxPoints);
    const kept = buckets[index];
    if (!kept || (point.used as number) > (kept.used as number)) buckets[index] = point;
  });
  const kept = buckets.filter((p): p is ContextPoint => p !== undefined);
  return kept[kept.length - 1] === last ? kept : [...kept, last];
}

export interface FootprintStep {
  at: number;
  /** Tokens resident across every context, each at its latest snapshot so far */
  total: number;
  byContext: Record<string, number>;
}

/**
 * How many tokens sit in context windows across a multi-agent run over time: a step function
 * that, at each snapshot of any context, sums every context's latest `used`. Snapshots at the
 * same instant make one step.
 */
export function footprintSeries(timelines: Record<string, ContextPoint[]>): FootprintStep[] {
  const events = Object.entries(timelines)
    .flatMap(([contextId, points]) =>
      points
        .filter((p) => p.kind === "snapshot" && p.used !== null)
        .map((p) => ({ contextId, at: ms(p.at), used: p.used as number })),
    )
    .sort((a, b) => a.at - b.at);

  const latest: Record<string, number> = {};
  const steps: FootprintStep[] = [];
  for (const event of events) {
    latest[event.contextId] = event.used;
    const step = {
      at: event.at,
      total: Object.values(latest).reduce((sum, used) => sum + used, 0),
      byContext: { ...latest },
    };
    if (steps[steps.length - 1]?.at === event.at) steps[steps.length - 1] = step;
    else steps.push(step);
  }
  return steps;
}

// ---------------------------------------------------------------------------
// Pending rows
// ---------------------------------------------------------------------------

function contextFromRow(row: ObservabilityEventRow): ContextScopeView {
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
    model: null,
    effort: null,
    models: [],
    efforts: [],
    firstAt: row.occurred_at,
    lastAt: row.occurred_at,
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    totalTokens: 0,
    promptTokens: 0,
    cacheHitRate: null,
    used: null,
    size: null,
    percent: null,
    peakUsed: null,
    compactions: 0,
    costsByCurrency: {},
    includedInParent: row.included_in_parent,
  };
}

const later = (a: string, b: string) => (ms(b) > ms(a) ? b : a);

const TOKEN_KEYS = [
  "inputTokens",
  "outputTokens",
  "thoughtTokens",
  "cachedReadTokens",
  "cachedWriteTokens",
  "totalTokens",
  "promptTokens",
] as const;

/** Adds (sign 1) or takes away (sign -1) one turn row's tokens; clamped once all rows are in. */
function addSpend(view: ContextScopeView, row: ObservabilityEventRow, sign: 1 | -1): void {
  const input = row.input_tokens ?? 0;
  const cachedRead = row.cached_read_tokens ?? 0;
  const cachedWrite = row.cached_write_tokens ?? 0;
  view.inputTokens += sign * input;
  view.outputTokens += sign * (row.output_tokens ?? 0);
  view.thoughtTokens += sign * (row.thought_tokens ?? 0);
  view.cachedReadTokens += sign * cachedRead;
  view.cachedWriteTokens += sign * cachedWrite;
  view.totalTokens += sign * (row.total_tokens ?? 0);
  view.promptTokens +=
    sign * promptTokensOf(row.vendor ?? view.vendor, { input, cachedRead, cachedWrite });
}

/**
 * Applies rows the reporter has not delivered yet to the database's context views, so a factory
 * agent or teammate shows up (and moves) now rather than after the next flush and refetch; a
 * context not yet in the database gets a view of its own. Only `sessionId`'s rows apply when it
 * is given.
 *
 * A snapshot's cost is its context's running total, which is also what the database's per-context
 * figure adds up to (the sum of deltas), so the newer total replaces it; a total that went down
 * is the agent resetting its count, which adds, as the backend's deltas do.
 */
export function overlayPendingContexts(
  contexts: ContextScopeView[],
  rows: ObservabilityEventRow[],
  sessionId?: string,
): ContextScopeView[] {
  const relevant = rows.filter((r) => sessionId === undefined || r.session_id === sessionId);
  if (relevant.length === 0) return contexts;

  const byId = new Map(
    contexts.map((c) => [c.contextId, { ...c, costsByCurrency: { ...c.costsByCurrency } }]),
  );
  const ordered = [...relevant].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  for (const row of ordered) {
    let view = byId.get(row.context_id);
    if (!view) {
      view = contextFromRow(row);
      byId.set(row.context_id, view);
    }
    view.lastAt = later(view.lastAt, row.occurred_at);
    if (row.model !== null) {
      view.model = row.model;
      if (!view.models.includes(row.model)) view.models = [...view.models, row.model];
    }
    if (row.effort !== null) {
      view.effort = row.effort;
      if (!view.efforts.includes(row.effort)) view.efforts = [...view.efforts, row.effort];
    }

    if (row.kind === "context") {
      if (row.context_used === null) continue;
      if (view.used !== null && isCompaction(view.used, row.context_used, row.context_size)) {
        view.compactions += 1;
      }
      view.used = row.context_used;
      view.size = row.context_size;
      view.percent =
        row.context_size !== null && row.context_size > 0
          ? Math.round((row.context_used / row.context_size) * 100)
          : null;
      view.peakUsed = Math.max(view.peakUsed ?? 0, row.context_used);
      if (row.cost_amount !== null && row.cost_currency !== null) {
        const known = view.costsByCurrency[row.cost_currency];
        view.costsByCurrency[row.cost_currency] =
          known === undefined || row.cost_amount >= known
            ? row.cost_amount
            : known + row.cost_amount;
      }
      continue;
    }

    view.turns += 1;
    addSpend(view, row, 1);
    // A team member's tokens are inside its parent's turn: the parent keeps only the residual,
    // as observability_spend computes it
    if (row.kind === "agent_turn" && row.included_in_parent && row.context_parent_id) {
      const parent = byId.get(row.context_parent_id);
      if (parent) addSpend(parent, row, -1);
    }
  }
  for (const view of byId.values()) {
    for (const key of TOKEN_KEYS) view[key] = Math.max(0, view[key]);
    view.cacheHitRate = view.promptTokens > 0 ? view.cachedReadTokens / view.promptTokens : null;
  }
  return [...byId.values()];
}

/** A context's undelivered rows as timeline points, the shape the backend's timeline returns. */
export function pendingPoints(rows: ObservabilityEventRow[], contextId: string): ContextPoint[] {
  return rows
    .filter((row) => row.context_id === contextId)
    .map((row) => {
      const snapshot = row.kind === "context";
      const turnId = snapshot ? row.attributes.turnId : row.id;
      return {
        at: row.occurred_at,
        kind: snapshot ? "snapshot" : "turn",
        turnId: typeof turnId === "string" ? turnId : null,
        used: row.context_used,
        size: row.context_size,
        costAmount: row.cost_amount,
        costCurrency: row.cost_currency,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        thoughtTokens: row.thought_tokens,
        cachedReadTokens: row.cached_read_tokens,
        cachedWriteTokens: row.cached_write_tokens,
        totalTokens: row.total_tokens,
        durationMs: row.duration_ms,
        model: row.model,
        effort: row.effort,
      } satisfies ContextPoint;
    });
}

/** Two point lists as one, oldest first, a point both hold (same kind, time and turn) once. */
export function mergePoints(saved: ContextPoint[], extra: ContextPoint[]): ContextPoint[] {
  if (extra.length === 0) return saved;
  const key = (p: ContextPoint) => `${p.kind}|${p.at}|${p.turnId ?? ""}`;
  const seen = new Set(saved.map(key));
  const fresh = extra.filter((p) => !seen.has(key(p)));
  if (fresh.length === 0) return saved;
  return [...saved, ...fresh].sort((a, b) => ms(a.at) - ms(b.at));
}

/**
 * The session's own window as this tab knows it, for when the backend cannot be reached: one root
 * context with the tab's totals and latest reading. The tab never saw a child's window.
 */
export function rootContextFromAggregate(
  agg: SessionAggregates,
  at: number = Date.now(),
): ContextScopeView {
  const when = new Date(at).toISOString();
  const cost = agg.cost && Number.isFinite(agg.cost.amount) ? agg.cost : null;
  const prompt = agg.inputTokens + agg.cachedReadTokens + agg.cachedWriteTokens;
  return {
    contextId: agg.sessionId,
    parentContextId: null,
    sessionId: agg.sessionId,
    kind: "session",
    label: null,
    harness: agg.harness ?? "direct",
    agentId: agg.agentId ?? "unknown",
    agentName: agg.agentName ?? null,
    vendor: agg.vendor ?? null,
    model: null,
    effort: agg.effort ?? null,
    models: [],
    efforts: [],
    firstAt: when,
    lastAt: when,
    turns: agg.turnsCount,
    inputTokens: agg.inputTokens,
    outputTokens: agg.outputTokens,
    thoughtTokens: agg.thoughtTokens,
    cachedReadTokens: agg.cachedReadTokens,
    cachedWriteTokens: agg.cachedWriteTokens,
    totalTokens: agg.totalTokens,
    promptTokens: prompt,
    cacheHitRate: prompt > 0 ? agg.cachedReadTokens / prompt : null,
    used: agg.contextUsed ?? null,
    size: agg.contextSize ?? null,
    percent: agg.contextPercent,
    peakUsed: agg.contextUsed ?? null,
    compactions: 0,
    costsByCurrency: cost ? { [cost.currency || "USD"]: cost.amount } : {},
    includedInParent: false,
  };
}

export interface SessionFigures {
  /** The session's own window, which the chat's usage button and gauge are about */
  root: ContextScopeView | null;
  /** Windows beyond the root: teammates, factory agents, subagents */
  extraWindows: number;
  /** Every window's own spend added up: a team member's tokens are not also in its parent's */
  totalTokens: number;
  /** What the session cost, per currency, leaving out windows whose cost is inside their parent's */
  costsByCurrency: Record<string, number>;
}

/** The headline figures of a session from its contexts, for the usage sheet's mini strip. */
export function sessionFigures(contexts: ContextScopeView[]): SessionFigures {
  const root =
    contexts.find((c) => c.kind === "session" && c.parentContextId === null) ??
    contexts.find((c) => c.contextId === c.sessionId) ??
    null;
  const costsByCurrency: Record<string, number> = {};
  for (const context of contexts) {
    if (context.includedInParent) continue;
    for (const [currency, amount] of Object.entries(context.costsByCurrency)) {
      costsByCurrency[currency] = (costsByCurrency[currency] ?? 0) + amount;
    }
  }
  return {
    root,
    extraWindows: root ? contexts.length - 1 : contexts.length,
    totalTokens: contexts.reduce((sum, c) => sum + c.totalTokens, 0),
    costsByCurrency,
  };
}
