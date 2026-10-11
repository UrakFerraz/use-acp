import { describe, expect, test } from "vitest";
import type { ContextPoint, ContextScopeView } from "../../backend/src/contract.ts";
import {
  buildContextTree,
  contextDetail,
  contextState,
  detectCompactions,
  downsample,
  flattenTree,
  footprintSeries,
  groupContexts,
  isCompaction,
  mergePoints,
  overlayPendingContexts,
  pendingPoints,
  rootContextFromAggregate,
  sessionFigures,
  turnContextRows,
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

describe("turnContextRows", () => {
  const turn = (seconds: number, id: string, extra: Partial<ContextPoint> = {}): ContextPoint => ({
    ...snapshot(seconds, null, null),
    kind: "turn",
    turnId: id,
    ...extra,
  });
  const during = (seconds: number, id: string | null, used: number): ContextPoint => ({
    ...snapshot(seconds, used),
    turnId: id,
  });

  test("gives each turn the window before and after it", () => {
    const rows = turnContextRows([
      during(1, "t1", 100),
      during(2, "t1", 150),
      turn(3, "t1", { inputTokens: 10, cachedReadTokens: 90, outputTokens: 5 }),
      during(4, "t2", 400),
      turn(5, "t2"),
    ]);
    expect(rows.map((r) => [r.index, r.before, r.after, r.delta])).toEqual([
      [1, null, 150, null],
      [2, 150, 400, 250],
    ]);
    expect(rows[0]).toMatchObject({ promptTokens: 100, outputTokens: 5, size: 1000 });
    // Nothing reported is not a prompt of zero
    expect(rows[1]?.promptTokens).toBeNull();
  });

  test("marks a turn that compacted, with the change it left", () => {
    const rows = turnContextRows([
      during(1, "t1", 900),
      turn(2, "t1"),
      during(3, "t2", 950),
      during(4, "t2", 200),
      during(5, "t2", 260),
      turn(6, "t2"),
    ]);
    expect(rows[1]).toMatchObject({ before: 900, after: 260, delta: -640, compacted: true });
    expect(rows[0]?.compacted).toBe(false);
  });

  test("a turn with no snapshot has no reading, and the next one starts from the last known", () => {
    const rows = turnContextRows([
      during(1, "t1", 100),
      turn(2, "t1"),
      turn(3, "t2"),
      during(4, "t3", 300),
      turn(5, "t3"),
    ]);
    expect(rows[1]).toMatchObject({ before: 100, after: null, delta: null });
    expect(rows[2]).toMatchObject({ before: 100, after: 300, delta: 200 });
  });

  test("a snapshot that names no turn is the next turn's, and after the last one, that one's", () => {
    const rows = turnContextRows([
      during(1, null, 100),
      turn(2, "t1"),
      during(3, null, 180),
      turn(4, "t2"),
      during(5, null, 190),
    ]);
    expect(rows.map((r) => r.after)).toEqual([100, 190]);
    expect(turnContextRows([during(1, null, 100)])).toEqual([]);
  });
});

describe("contextDetail", () => {
  const turn = (seconds: number, id: string): ContextPoint => ({
    ...snapshot(seconds, null, null),
    kind: "turn",
    turnId: id,
  });
  const during = (seconds: number, id: string, used: number): ContextPoint => ({
    ...snapshot(seconds, used),
    turnId: id,
  });
  const growing = [
    during(1, "t1", 100),
    turn(2, "t1"),
    during(3, "t2", 200),
    turn(4, "t2"),
    during(5, "t3", 400),
    turn(6, "t3"),
  ];

  test("works out the room left, the peak and how many turns the window has at this rate", () => {
    const detail = contextDetail(view("s1", { used: 400, size: 1000, peakUsed: 400 }), growing);
    expect(detail).toMatchObject({
      used: 400,
      size: 1000,
      free: 600,
      peakUsed: 400,
      peakPercent: 40,
      compactions: 0,
      lastSnapshotAt: at(5),
      // t2 added 100 and t3 200; t1 had nothing before it to compare with
      growthPerTurn: 150,
      turnsLeft: 4,
    });
    expect(detail.state.percent).toBe(40);
  });

  test("measures growth only since the last compaction", () => {
    const points = [
      ...growing,
      during(7, "t4", 50),
      turn(8, "t4"),
      during(9, "t5", 70),
      turn(10, "t5"),
      during(11, "t6", 110),
      turn(12, "t6"),
    ];
    const detail = contextDetail(view("s1", { used: 110, size: 1000, peakUsed: 400 }), points);
    expect(detail).toMatchObject({ compactions: 1, growthPerTurn: 30, turnsLeft: 29 });
    expect(detail.peakPercent).toBe(40);
  });

  test("says nothing about growth with too few turns, or about room without a window", () => {
    const few = contextDetail(view("s1", { used: 200, size: 1000 }), growing.slice(0, 4));
    expect(few).toMatchObject({ growthPerTurn: null, turnsLeft: null, free: 800 });

    // agy: tokens, and no window at all
    const agy = contextDetail(view("s1", { agentId: "agy", totalTokens: 5000 }), [turn(1, "t1")]);
    expect(agy).toMatchObject({
      used: null,
      size: null,
      free: null,
      peakUsed: null,
      peakPercent: null,
      lastSnapshotAt: null,
      turnsLeft: null,
    });
    expect(agy.state.reporting).toBe("tokens-only");
  });

  test("a window that is not growing has no turns-left estimate", () => {
    const flat = [
      during(1, "t1", 300),
      turn(2, "t1"),
      during(3, "t2", 300),
      turn(4, "t2"),
      during(5, "t3", 290),
      turn(6, "t3"),
    ];
    const detail = contextDetail(view("s1", { used: 290, size: 1000 }), flat);
    expect(detail.growthPerTurn).toBe(-5);
    expect(detail.turnsLeft).toBeNull();
  });
});

describe("groupContexts", () => {
  const contexts = [
    view("a", { agentId: "claude", model: "sonnet", used: 500, size: 1000, lastAt: at(1) }),
    view("b", {
      agentId: "claude",
      model: "opus",
      sessionId: "s2",
      used: 100_000,
      size: 1_000_000,
      compactions: 2,
      lastAt: at(5),
    }),
    view("c", { agentId: "codex", agentName: "Codex", model: "gpt", used: 900, size: 1000 }),
    view("d", { agentId: "agy", agentName: "Antigravity", model: null, totalTokens: 4000 }),
  ];

  test("gathers windows by engine, fullest first, with every window size it holds", () => {
    const groups = groupContexts(contexts, "engine");
    expect(groups.map((g) => g.key)).toEqual(["codex", "claude", "agy"]);
    expect(groups[1]).toMatchObject({
      label: "Claude Code",
      reporting: 2,
      fullestPercent: 50,
      used: 100_500,
      sizes: [1000, 1_000_000],
      compactions: 2,
      lastAt: at(5),
    });
    expect(groups[1]?.fullest?.contextId).toBe("a");
  });

  test("counts a window with no size without calling it empty", () => {
    const agy = groupContexts(contexts, "engine").at(-1);
    expect(agy).toMatchObject({
      key: "agy",
      reporting: 0,
      fullest: null,
      fullestPercent: null,
      sizes: [],
    });
    expect(agy?.contexts).toHaveLength(1);
  });

  test("gathers by model and by session, keeping every window", () => {
    const byModel = groupContexts(contexts, "model");
    expect(byModel.map((g) => g.key).sort()).toEqual(["", "gpt", "opus", "sonnet"]);
    const bySession = groupContexts(contexts, "session");
    expect(bySession.map((g) => [g.key, g.contexts.length])).toEqual([
      ["s1", 3],
      ["s2", 1],
    ]);
    expect(bySession.reduce((sum, g) => sum + g.contexts.length, 0)).toBe(contexts.length);
  });
});
