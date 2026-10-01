import { describe, expect, test } from "vitest";
import type { ContextPoint, ContextScopeView } from "../../backend/src/contract.ts";
import {
  buildContextTree,
  contextState,
  detectCompactions,
  downsample,
  flattenTree,
  footprintSeries,
  isCompaction,
  mergePoints,
  overlayPendingContexts,
  pendingPoints,
  rootContextFromAggregate,
  sessionFigures,
} from "./observability-context.js";
import type { ObservabilityEventRow } from "./observability-events.js";

const at = (seconds: number) => new Date(Date.UTC(2026, 8, 30, 12, 0, seconds)).toISOString();

function view(contextId: string, overrides: Partial<ContextScopeView> = {}): ContextScopeView {
  return {
    contextId,
    parentContextId: null,
    sessionId: "s1",
    kind: "session",
    label: null,
    harness: "direct",
    agentId: "claude",
    agentName: "Claude Code",
    vendor: "anthropic",
    model: "sonnet",
    effort: null,
    models: ["sonnet"],
    efforts: [],
    firstAt: at(0),
    lastAt: at(0),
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
    includedInParent: false,
    ...overrides,
  };
}

const child = (
  id: string,
  parent: string,
  firstAt: number,
  extra: Partial<ContextScopeView> = {},
) => view(id, { parentContextId: parent, kind: "teammate", firstAt: at(firstAt), ...extra });

function snapshot(seconds: number, used: number | null, size: number | null = 1000): ContextPoint {
  return {
    at: at(seconds),
    kind: "snapshot",
    turnId: null,
    used,
    size,
    costAmount: null,
    costCurrency: null,
    inputTokens: null,
    outputTokens: null,
    thoughtTokens: null,
    cachedReadTokens: null,
    cachedWriteTokens: null,
    totalTokens: null,
    durationMs: null,
    model: null,
    effort: null,
  };
}

describe("buildContextTree", () => {
  test("nests children under their parent, oldest first", () => {
    const tree = buildContextTree([
      child("s1:b", "s1", 20),
      view("s1"),
      child("s1:a", "s1", 10),
      child("s1:a:sub", "s1:a", 15, { kind: "subagent" }),
    ]);
    expect(tree).toHaveLength(1);
    expect(flattenTree(tree).map((n) => [n.context.contextId, n.depth])).toEqual([
      ["s1", 0],
      ["s1:a", 1],
      ["s1:a:sub", 2],
      ["s1:b", 1],
    ]);
  });

  test("a context whose parent is not in the list becomes a root, after the main sessions", () => {
    const tree = buildContextTree([child("orphan", "gone", 0), view("s1", { firstAt: at(5) })]);
    expect(tree.map((n) => n.context.contextId)).toEqual(["s1", "orphan"]);
  });

  test("a parent cycle neither loops nor loses a context", () => {
    const tree = buildContextTree([child("a", "b", 0), child("b", "a", 1)]);
    expect(
      flattenTree(tree)
        .map((n) => n.context.contextId)
        .sort(),
    ).toEqual(["a", "b"]);
  });
});

describe("contextState", () => {
  test("a window is measured and leveled", () => {
    expect(contextState(view("c", { used: 850, size: 1000 }))).toEqual({
      reporting: "full",
      percent: 85,
      level: "critical",
    });
  });

  test("tokens with no window (agy), and nothing at all (opencode)", () => {
    expect(contextState(view("c", { totalTokens: 10 })).reporting).toBe("tokens-only");
    expect(contextState(view("c", { used: 18000, size: 0 }))).toEqual({
      reporting: "tokens-only",
      percent: null,
      level: null,
    });
    expect(contextState(view("c", { turns: 3 })).reporting).toBe("silent");
  });
});

describe("compactions", () => {
  test("a drop of 20% of the window counts; a smaller one does not", () => {
    expect(isCompaction(500, 300, 1000)).toBe(true);
    expect(isCompaction(500, 301, 1000)).toBe(false);
    expect(isCompaction(300, 500, 1000)).toBe(false);
  });

  test("with no window, a drop of 30% of what was used", () => {
    expect(isCompaction(1000, 700, 0)).toBe(true);
    expect(isCompaction(1000, 701, null)).toBe(false);
  });

  test("finds each compaction among the snapshots, ignoring turns", () => {
    const turn = { ...snapshot(2, null), kind: "turn" as const };
    const points = [
      snapshot(1, 500),
      turn,
      snapshot(3, 100),
      snapshot(4, 150),
      snapshot(5, 900),
      snapshot(6, 0),
    ];
    expect(detectCompactions(points).map((p) => p.at)).toEqual([at(3), at(6)]);
  });
});

describe("downsample", () => {
  test("keeps short series as they are", () => {
    const points = [snapshot(1, 1), snapshot(2, 2)];
    expect(downsample(points, 10)).toEqual(points);
  });

  test("keeps each bucket's peak, so a compaction still shows as a drop", () => {
    const points = Array.from({ length: 100 }, (_, i) => snapshot(i, i < 50 ? i * 10 : 5));
    const kept = downsample(points, 10);
    expect(kept.length).toBeLessThanOrEqual(11);
    expect(Math.max(...kept.map((p) => p.used as number))).toBe(490);
    expect(kept.some((p, i) => i > 0 && (p.used as number) < (kept[i - 1]?.used as number))).toBe(
      true,
    );
  });

  test("always ends on the latest snapshot", () => {
    const points = Array.from({ length: 50 }, (_, i) => snapshot(i, 1000 - i));
    expect(downsample(points, 5).at(-1)?.at).toBe(at(49));
  });
});

describe("footprintSeries", () => {
  test("sums every context's latest occupancy at each step", () => {
    const steps = footprintSeries({
      main: [snapshot(1, 100), snapshot(3, 300)],
      member: [snapshot(2, 50), snapshot(3, 10)],
    });
    expect(steps.map((s) => [s.at, s.total])).toEqual([
      [Date.parse(at(1)), 100],
      [Date.parse(at(2)), 150],
      [Date.parse(at(3)), 310],
    ]);
    expect(steps[2]?.byContext).toEqual({ main: 300, member: 10 });
  });

  test("is empty when no context reported a window", () => {
    expect(footprintSeries({ a: [snapshot(1, null)] })).toEqual([]);
  });
});

function row(overrides: Partial<ObservabilityEventRow>): ObservabilityEventRow {
  return {
    id: "r",
    kind: "agent_turn",
    occurred_at: at(30),
    parent_id: null,
    agent_id: "claude",
    agent_name: "Claude Code",
    model: "sonnet",
    session_id: "s1",
    connection_url: null,
    context_id: "s1",
    context_parent_id: null,
    context_kind: "session",
    context_label: null,
    harness: "direct",
    vendor: null,
    effort: null,
    included_in_parent: false,
    input_tokens: null,
    output_tokens: null,
    thought_tokens: null,
    cached_read_tokens: null,
    cached_write_tokens: null,
    total_tokens: null,
    context_used: null,
    context_size: null,
    cost_amount: null,
    cost_currency: null,
    started_at: null,
    ended_at: null,
    duration_ms: null,
    first_chunk_ms: null,
    tool_calls: null,
    stop_reason: null,
    error: null,
    interrupted: null,
    attributes: {},
    ...overrides,
  };
}

describe("overlayPendingContexts", () => {
  const factoryAgent = {
    context_id: "m1",
    context_parent_id: "s1",
    context_kind: "factory_agent" as const,
    context_label: "planner",
    harness: "software-factory",
    model: "opus",
    effort: "high",
  };

  test("changes nothing when nothing is pending", () => {
    const contexts = [view("s1")];
    expect(overlayPendingContexts(contexts, [])).toBe(contexts);
  });

  test("a context the database has not seen yet gets a view of its own", () => {
    const contexts = overlayPendingContexts(
      [view("s1")],
      [
        row({
          ...factoryAgent,
          id: "t1",
          input_tokens: 80,
          cached_read_tokens: 20,
          total_tokens: 100,
        }),
        row({
          ...factoryAgent,
          id: "t1:ctx",
          kind: "context",
          context_used: 400,
          context_size: 1000,
          cost_amount: 0.1,
          cost_currency: "USD",
        }),
      ],
    );
    const agent = contexts.find((c) => c.contextId === "m1");
    expect(agent).toMatchObject({
      parentContextId: "s1",
      kind: "factory_agent",
      label: "planner",
      harness: "software-factory",
      models: ["opus"],
      efforts: ["high"],
      turns: 1,
      totalTokens: 100,
      promptTokens: 100,
      cacheHitRate: 0.2,
      used: 400,
      percent: 40,
      peakUsed: 400,
      costsByCurrency: { USD: 0.1 },
    });
  });

  test("a direct session's turn adds to its own context", () => {
    const [main] = overlayPendingContexts(
      [view("s1", { turns: 2, totalTokens: 50 })],
      [row({ kind: "turn", total_tokens: 10, input_tokens: 10 })],
    );
    expect(main).toMatchObject({ turns: 3, totalTokens: 60 });
  });

  test("a team member's tokens move from its parent's turn to its own context", () => {
    const member = {
      context_id: "s1:geo",
      context_parent_id: "s1",
      context_kind: "teammate" as const,
      included_in_parent: true,
    };
    const contexts = overlayPendingContexts(
      [view("s1")],
      [
        row({ id: "t", kind: "turn", input_tokens: 70, output_tokens: 30, total_tokens: 100 }),
        row({ ...member, id: "t:geo", input_tokens: 40, output_tokens: 20, total_tokens: 60 }),
      ],
    );
    const byId = Object.fromEntries(contexts.map((c) => [c.contextId, c]));
    expect(byId.s1).toMatchObject({ turns: 1, totalTokens: 40, inputTokens: 30 });
    expect(byId["s1:geo"]).toMatchObject({ turns: 1, totalTokens: 60, includedInParent: true });
  });

  test("a newer running cost replaces the context's; a lower one is a reset and adds", () => {
    const costed = (id: string, amount: number) =>
      row({
        id,
        kind: "context",
        context_used: 1,
        context_size: 10,
        cost_amount: amount,
        cost_currency: "USD",
      });
    const [grown] = overlayPendingContexts(
      [view("s1", { costsByCurrency: { USD: 0.2 } })],
      [costed("a", 0.35)],
    );
    expect(grown?.costsByCurrency).toEqual({ USD: 0.35 });
    const [reset] = overlayPendingContexts(
      [view("s1", { costsByCurrency: { USD: 0.4 } })],
      [costed("b", 0.05)],
    );
    expect(reset?.costsByCurrency.USD).toBeCloseTo(0.45, 8);
  });

  test("counts a pending compaction", () => {
    const [main] = overlayPendingContexts(
      [view("s1", { used: 800, size: 1000, peakUsed: 800 })],
      [row({ kind: "context", context_used: 100, context_size: 1000 })],
    );
    expect(main).toMatchObject({ used: 100, peakUsed: 800, compactions: 1 });
  });

  test("only the given session's rows apply, and inputs are not mutated", () => {
    const contexts = [view("s1", { costsByCurrency: { USD: 1 } })];
    const snapshotBefore = structuredClone(contexts);
    const out = overlayPendingContexts(
      contexts,
      [row({ session_id: "other", context_id: "other", total_tokens: 5 })],
      "s1",
    );
    expect(out).toBe(contexts);
    overlayPendingContexts(contexts, [
      row({
        kind: "context",
        context_used: 1,
        context_size: 2,
        cost_amount: 3,
        cost_currency: "USD",
      }),
    ]);
    expect(contexts).toEqual(snapshotBefore);
  });
});

describe("pendingPoints and mergePoints", () => {
  test("undelivered rows become points of their own context only", () => {
    const points = pendingPoints(
      [
        row({ id: "t1", context_id: "m1", total_tokens: 9, occurred_at: at(40) }),
        row({
          id: "t1:ctx",
          kind: "context",
          context_id: "m1",
          context_used: 5,
          context_size: 10,
          attributes: { turnId: "t1" },
          occurred_at: at(40),
        }),
        row({ id: "x", context_id: "other" }),
      ],
      "m1",
    );
    expect(points.map((p) => [p.kind, p.turnId])).toEqual([
      ["turn", "t1"],
      ["snapshot", "t1"],
    ]);
    expect(points[1]).toMatchObject({ used: 5, size: 10, totalTokens: null });
  });

  test("merges oldest first, without repeating a point the database already has", () => {
    const saved = [snapshot(1, 10), snapshot(3, 30)];
    const merged = mergePoints(saved, [snapshot(3, 30), snapshot(2, 20)]);
    expect(merged.map((p) => p.used)).toEqual([10, 20, 30]);
    expect(mergePoints(saved, [snapshot(1, 10)])).toBe(saved);
  });
});

describe("rootContextFromAggregate", () => {
  test("the tab's own totals and latest window, as one root context", () => {
    const root = rootContextFromAggregate(
      {
        sessionId: "s1",
        agentId: "claude",
        agentName: "Claude Code",
        turnsCount: 2,
        inputTokens: 10,
        outputTokens: 5,
        thoughtTokens: 0,
        cachedReadTokens: 30,
        cachedWriteTokens: 0,
        totalTokens: 45,
        contextUsed: 400,
        contextSize: 1000,
        contextPercent: 40,
        cost: { amount: 0.2, currency: "USD" },
        hasUsage: true,
        latency: {
          turns: 2,
          medianMs: 1,
          slowestMs: 1,
          medianFirstChunkMs: null,
          toolCalls: 0,
          errors: 0,
        },
      },
      Date.parse(at(0)),
    );
    expect(root).toMatchObject({
      contextId: "s1",
      kind: "session",
      parentContextId: null,
      turns: 2,
      totalTokens: 45,
      cacheHitRate: 0.75,
      used: 400,
      percent: 40,
      costsByCurrency: { USD: 0.2 },
      firstAt: at(0),
    });
  });
});

describe("sessionFigures", () => {
  test("adds every window's own spend and leaves a member's cost out of the total", () => {
    const figures = sessionFigures([
      view("s1", {
        totalTokens: 400,
        costsByCurrency: { USD: 0.5 },
        used: 50,
        size: 100,
        percent: 50,
      }),
      child("s1:a", "s1", 1, {
        totalTokens: 300,
        costsByCurrency: { USD: 0.2 },
        includedInParent: true,
      }),
      child("s1:b", "s1", 2, { totalTokens: 200, costsByCurrency: { EUR: 1 } }),
    ]);
    expect(figures.root?.contextId).toBe("s1");
    expect(figures.extraWindows).toBe(2);
    expect(figures.totalTokens).toBe(900);
    expect(figures.costsByCurrency).toEqual({ USD: 0.5, EUR: 1 });
  });

  test("no root yet (only a child has reported) counts every window as extra", () => {
    const figures = sessionFigures([child("s1:a", "s1", 1)]);
    expect(figures.root).toBeNull();
    expect(figures.extraWindows).toBe(1);
  });
});
