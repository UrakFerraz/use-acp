import { describe, expect, test } from "vitest";
import type { SessionRollup, TurnView } from "../../backend/src/contract.ts";
import type { TurnTiming, TurnUsage } from "../../src/state/types.js";
import type { Session } from "./agents.js";
import type { ObservabilityEventRow } from "./observability-events.js";
import {
  aggregateFromRollup,
  detailsByTurn,
  mergeSessionView,
  overlayPending,
  rowTotalTokens,
  totalTokensOf,
  turnRows,
  withKnownSessions,
} from "./observability-merge.js";

function rollup(overrides: Partial<SessionRollup> = {}): SessionRollup {
  return {
    sessionId: "s1",
    label: null,
    agentId: "claude",
    agentName: "Claude Code ACP",
    model: "sonnet",
    harness: "direct",
    vendor: "anthropic",
    effort: null,
    promptTokens: 0,
    cacheHitRate: null,
    contexts: 1,
    peakContextPercent: null,
    costsByCurrency: { USD: 0.3 },
    firstAt: "2026-09-20T10:00:00.000Z",
    lastAt: "2026-09-20T10:05:00.000Z",
    turnsCount: 2,
    reportingTurns: 2,
    inputTokens: 15,
    outputTokens: 25,
    thoughtTokens: 0,
    cachedReadTokens: 4,
    cachedWriteTokens: 0,
    totalTokens: 40,
    contextUsed: 200,
    contextSize: 1000,
    cost: { amount: 0.3, currency: "USD" },
    hasUsage: true,
    latency: {
      turns: 2,
      medianMs: 2000,
      slowestMs: 3000,
      medianFirstChunkMs: 300,
      toolCalls: 3,
      errors: 1,
    },
    ...overrides,
  };
}

function row(overrides: Partial<ObservabilityEventRow>): ObservabilityEventRow {
  return {
    id: "r",
    kind: "turn",
    occurred_at: "2026-09-20T11:00:00.000Z",
    parent_id: null,
    agent_id: "claude",
    agent_name: "Claude Code ACP",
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

describe("aggregateFromRollup", () => {
  test("maps a rollup onto the row the session table renders", () => {
    const agg = aggregateFromRollup(rollup(), (id) => (id === "s1" ? "My chat" : undefined));
    expect(agg).toMatchObject({
      sessionId: "s1",
      agentId: "claude",
      agentName: "Claude Code ACP",
      title: "My chat",
      turnsCount: 2,
      totalTokens: 40,
      contextUsed: 200,
      contextSize: 1000,
      contextPercent: 20,
      cost: { amount: 0.3, currency: "USD" },
      hasUsage: true,
      latency: { turns: 2, medianMs: 2000, toolCalls: 3, errors: 1 },
      promptTokens: 0,
      contexts: 1,
      peakContextPercent: null,
      harness: "direct",
      vendor: "anthropic",
      model: "sonnet",
      effort: null,
    });
  });

  test("has no context percent when the agent reported no window", () => {
    const agg = aggregateFromRollup(rollup({ contextUsed: null, contextSize: null, cost: null }));
    expect(agg.contextPercent).toBeNull();
    expect(agg.contextUsed).toBeUndefined();
    expect(agg.cost).toBeNull();
  });

  test("a zero-size window is not a percentage", () => {
    expect(
      aggregateFromRollup(rollup({ contextUsed: 5, contextSize: 0 })).contextPercent,
    ).toBeNull();
  });

  test("does not share its latency object with the rollup", () => {
    const source = rollup();
    const agg = aggregateFromRollup(source);
    agg.latency.errors = 99;
    expect(source.latency.errors).toBe(1);
  });
});

describe("overlayPending", () => {
  const base = () => [aggregateFromRollup(rollup())];

  test("changes nothing when nothing is pending", () => {
    const aggs = base();
    expect(overlayPending(aggs, [])).toBe(aggs);
  });

  test("adds a pending turn's tokens, count, tools and errors to its session", () => {
    const [agg] = overlayPending(base(), [
      row({
        kind: "turn",
        input_tokens: 10,
        output_tokens: 20,
        total_tokens: 30,
        duration_ms: 5000,
        first_chunk_ms: 100,
        tool_calls: 2,
        error: "boom",
      }),
    ]);
    expect(agg).toMatchObject({
      turnsCount: 3,
      inputTokens: 25,
      outputTokens: 45,
      totalTokens: 70,
      latency: { turns: 3, slowestMs: 5000, toolCalls: 5, errors: 2 },
    });
  });

  test("leaves an existing median alone, since one sample cannot move it", () => {
    const [agg] = overlayPending(base(), [row({ duration_ms: 9000 })]);
    expect(agg?.latency.medianMs).toBe(2000);
    expect(agg?.latency.medianFirstChunkMs).toBe(300);
  });

  test("a session with no finished turn yet takes the pending turn's own timing", () => {
    const empty = aggregateFromRollup(
      rollup({
        turnsCount: 0,
        reportingTurns: 0,
        hasUsage: false,
        contextUsed: null,
        contextSize: null,
        cost: null,
        totalTokens: 0,
        latency: {
          turns: 0,
          medianMs: null,
          slowestMs: null,
          medianFirstChunkMs: null,
          toolCalls: 0,
          errors: 0,
        },
      }),
    );
    const [agg] = overlayPending([empty], [row({ duration_ms: 700, first_chunk_ms: 90 })]);
    expect(agg?.latency).toMatchObject({
      turns: 1,
      medianMs: 700,
      slowestMs: 700,
      medianFirstChunkMs: 90,
    });
  });

  test("a turn with no tokens counts, and does not claim usage", () => {
    const silent = aggregateFromRollup(
      rollup({ hasUsage: false, contextUsed: null, contextSize: null, cost: null }),
    );
    const [agg] = overlayPending([silent], [row({ duration_ms: 100 })]);
    expect(agg?.turnsCount).toBe(3);
    expect(agg?.hasUsage).toBe(false);
  });

  test("a pending context row updates occupancy and cost", () => {
    const [agg] = overlayPending(base(), [
      row({
        kind: "context",
        context_used: 500,
        context_size: 1000,
        cost_amount: 0.45,
        cost_currency: "USD",
      }),
    ]);
    expect(agg).toMatchObject({
      contextUsed: 500,
      contextSize: 1000,
      contextPercent: 50,
      cost: { amount: 0.45, currency: "USD" },
    });
  });

  test("a context row without a cost keeps the cost already known", () => {
    const [agg] = overlayPending(base(), [
      row({ kind: "context", context_used: 300, context_size: 1000 }),
    ]);
    expect(agg?.cost).toEqual({ amount: 0.3, currency: "USD" });
    expect(agg?.contextUsed).toBe(300);
  });

  test("a team member's turn is never counted, since its turn already holds its tokens", () => {
    const [agg] = overlayPending(base(), [
      row({
        kind: "agent_turn",
        parent_id: "t",
        context_id: "s1:geo",
        included_in_parent: true,
        input_tokens: 999,
        total_tokens: 999,
      }),
    ]);
    expect(agg?.totalTokens).toBe(40);
    expect(agg?.turnsCount).toBe(2);
  });

  test("a factory agent's turn adds its tokens to the session, but is not a root turn", () => {
    const [agg] = overlayPending(base(), [
      row({
        kind: "agent_turn",
        context_id: "s1:planner",
        input_tokens: 7,
        output_tokens: 3,
        total_tokens: 10,
      }),
    ]);
    expect(agg?.totalTokens).toBe(50);
    expect(agg?.inputTokens).toBe(22);
    expect(agg?.turnsCount).toBe(2);
    expect(agg?.latency.turns).toBe(2);
  });

  test("adds a pending turn's prompt tokens: input plus cached reads and writes", () => {
    const tokens = { input_tokens: 10, cached_read_tokens: 30, cached_write_tokens: 5 };
    const [first] = base();
    const [anthropic] = overlayPending([{ ...first, promptTokens: 100 } as never], [row(tokens)]);
    expect(anthropic?.promptTokens).toBe(145);
    // The same for OpenAI: codex-acp's input excludes the cache too
    const [openai] = overlayPending(
      [{ ...first, promptTokens: 100, vendor: "openai" } as never],
      [row(tokens)],
    );
    expect(openai?.promptTokens).toBe(145);
    // Offline: no server figure to add to, so the tab works it out itself
    const [offline] = overlayPending(
      [{ ...first, promptTokens: undefined } as never],
      [row(tokens)],
    );
    expect(offline?.promptTokens).toBeUndefined();
  });

  test("a child context's snapshot is not the session's window", () => {
    const [agg] = overlayPending(base(), [
      row({ kind: "context", context_id: "s1:geo", context_used: 999, context_size: 1000 }),
    ]);
    expect(agg).toEqual(base()[0]);
  });

  test("a pending row for an unseen session creates it", () => {
    const aggs = overlayPending(
      base(),
      [
        row({
          session_id: "fresh",
          total_tokens: 8,
          input_tokens: 3,
          output_tokens: 5,
          duration_ms: 10,
        }),
      ],
      {},
      (id) => (id === "fresh" ? "Brand new" : undefined),
    );
    const fresh = aggs.find((a) => a.sessionId === "fresh");
    expect(fresh).toMatchObject({
      agentId: "claude",
      agentName: "Claude Code ACP",
      title: "Brand new",
      turnsCount: 1,
      totalTokens: 8,
      hasUsage: true,
    });
    expect(aggs).toHaveLength(2);
  });

  test("respects the agent and model filters", () => {
    const rows = [
      row({ agent_id: "opencode", session_id: "x" }),
      row({ model: "opus", session_id: "y" }),
    ];
    expect(overlayPending(base(), rows, { agentId: "claude" }).map((a) => a.sessionId)).toEqual([
      "s1",
      "y",
    ]);
    expect(overlayPending(base(), rows, { model: "sonnet" }).map((a) => a.sessionId)).toEqual([
      "s1",
      "x",
    ]);
  });

  test("applies pending rows in time order, whatever order they arrive in", () => {
    const [agg] = overlayPending(base(), [
      row({
        id: "late",
        kind: "context",
        occurred_at: "2026-09-20T12:00:00.000Z",
        context_used: 700,
        context_size: 1000,
      }),
      row({
        id: "early",
        kind: "context",
        occurred_at: "2026-09-20T11:00:00.000Z",
        context_used: 600,
        context_size: 1000,
      }),
    ]);
    expect(agg?.contextUsed).toBe(700);
  });

  test("does not mutate its inputs", () => {
    const aggs = base();
    const before = JSON.stringify(aggs);
    overlayPending(aggs, [row({ total_tokens: 5, tool_calls: 1, duration_ms: 1 })]);
    expect(JSON.stringify(aggs)).toBe(before);
  });
});

describe("withKnownSessions", () => {
  const listed: Session[] = [
    {
      id: "s1",
      agentId: "claude",
      agentName: "Claude Code ACP",
      createdAt: new Date(),
      lastActiveAt: new Date(),
    },
    {
      id: "s9",
      agentId: "opencode",
      agentName: "OpenCode ACP",
      title: "Idle",
      createdAt: new Date(),
      lastActiveAt: new Date(),
    },
  ];

  test("adds an empty row for a listed session the database has not heard of", () => {
    const out = withKnownSessions([aggregateFromRollup(rollup())], listed);
    expect(out.map((a) => a.sessionId)).toEqual(["s1", "s9"]);
    expect(out[1]).toMatchObject({
      title: "Idle",
      agentId: "opencode",
      turnsCount: 0,
      hasUsage: false,
    });
  });

  test("leaves listed sessions that already have a row alone", () => {
    const aggs = [aggregateFromRollup(rollup())];
    expect(withKnownSessions(aggs, [listed[0] as Session])).toBe(aggs);
  });

  test("an agent filter keeps only that agent's idle sessions", () => {
    const out = withKnownSessions([], listed, { agentId: "opencode" });
    expect(out.map((a) => a.sessionId)).toEqual(["s9"]);
  });

  test("a model filter adds nothing, since the demo's list knows no models", () => {
    const aggs = [aggregateFromRollup(rollup())];
    expect(withKnownSessions(aggs, listed, { model: "sonnet" })).toBe(aggs);
  });
});

describe("mergeSessionView", () => {
  const turnView = (overrides: Partial<TurnView>): TurnView => ({
    id: "t1",
    sessionId: "s1",
    agentId: "claude",
    agentName: "Claude Code ACP",
    model: "sonnet",
    occurredAt: "2026-09-20T10:00:02.000Z",
    startedAt: "2026-09-20T10:00:00.000Z",
    endedAt: "2026-09-20T10:00:02.000Z",
    durationMs: 2000,
    firstChunkMs: 300,
    toolCalls: 1,
    stopReason: "end_turn",
    error: null,
    interrupted: false,
    attributes: {},
    children: [],
    inputTokens: 10,
    outputTokens: 20,
    thoughtTokens: null,
    cachedReadTokens: null,
    cachedWriteTokens: null,
    totalTokens: 30,
    ...overrides,
  });
  const liveTiming = (
    id: string,
    startedAt: number,
    extra: Partial<TurnTiming> = {},
  ): TurnTiming => ({
    id,
    startedAt,
    endedAt: startedAt + 1,
    durationMs: 1,
    toolCalls: 0,
    ...extra,
  });
  const liveUsage = (id: string, timestamp: number, total: number): TurnUsage => ({
    id,
    timestamp,
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: total },
  });
  const emptyLive = { sessionUsage: null, turnUsages: [], turnTimings: [] };

  test("with no history, the live store is the answer", () => {
    const live = { ...emptyLive, turnTimings: [liveTiming("a", 1)] };
    expect(mergeSessionView(null, live)).toBe(live);
  });

  test("after a reload, history alone fills the view", () => {
    const view = mergeSessionView(
      {
        turns: [
          turnView({ id: "t1" }),
          turnView({
            id: "t2",
            occurredAt: "2026-09-20T10:05:00.000Z",
            startedAt: "2026-09-20T10:04:58.000Z",
          }),
        ],
        rollup: rollup(),
      },
      emptyLive,
    );
    expect(view.turnTimings.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(view.turnUsages.map((u) => u.id)).toEqual(["t1", "t2"]);
    expect(view.turnTimings[0]).toMatchObject({
      startedAt: Date.parse("2026-09-20T10:00:00.000Z"),
      durationMs: 2000,
      firstChunkMs: 300,
      toolCalls: 1,
      stopReason: "end_turn",
    });
    expect(view.turnUsages[0]?.usage).toEqual({
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
    });
  });

  test("a turn in both history and the live store is one turn, not two", () => {
    const view = mergeSessionView(
      { turns: [turnView({ id: "shared" })], rollup: null },
      {
        ...emptyLive,
        turnTimings: [liveTiming("shared", 5)],
        turnUsages: [liveUsage("shared", 5, 99)],
      },
    );
    expect(view.turnTimings).toHaveLength(1);
    expect(view.turnUsages).toHaveLength(1);
    // The live copy wins
    expect(view.turnUsages[0]?.usage.totalTokens).toBe(99);
    expect(view.turnTimings[0]?.startedAt).toBe(5);
  });

  test("interleaves old history with this tab's newer turns in time order", () => {
    const view = mergeSessionView(
      { turns: [turnView({ id: "old" })], rollup: null },
      { ...emptyLive, turnTimings: [liveTiming("new", Date.parse("2026-09-20T12:00:00.000Z"))] },
    );
    expect(view.turnTimings.map((t) => t.id)).toEqual(["old", "new"]);
  });

  test("a historic turn with no tokens has timing but no usage", () => {
    const view = mergeSessionView(
      {
        turns: [
          turnView({ id: "quiet", inputTokens: null, outputTokens: null, totalTokens: null }),
        ],
        rollup: null,
      },
      emptyLive,
    );
    expect(view.turnTimings).toHaveLength(1);
    expect(view.turnUsages).toEqual([]);
  });

  test("keeps optional token counts only when they were reported", () => {
    const view = mergeSessionView(
      {
        turns: [turnView({ thoughtTokens: 7, cachedReadTokens: 4, cachedWriteTokens: null })],
        rollup: null,
      },
      emptyLive,
    );
    expect(view.turnUsages[0]?.usage).toEqual({
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
      thoughtTokens: 7,
      cachedReadTokens: 4,
    });
  });

  test("carries an error and an interruption into the timing", () => {
    const view = mergeSessionView(
      { turns: [turnView({ error: "boom", stopReason: null, interrupted: true })], rollup: null },
      emptyLive,
    );
    expect(view.turnTimings[0]).toMatchObject({ error: "boom", interrupted: true });
    expect(view.turnTimings[0]?.stopReason).toBeUndefined();
  });

  test("the context reading is the live one, else the stored one", () => {
    const history = { turns: [], rollup: rollup() };
    const stored = mergeSessionView(history, emptyLive).sessionUsage;
    expect(stored).toMatchObject({ used: 200, size: 1000, cost: { amount: 0.3, currency: "USD" } });

    const liveUsage = { used: 900, size: 1000 } as never;
    expect(mergeSessionView(history, { ...emptyLive, sessionUsage: liveUsage }).sessionUsage).toBe(
      liveUsage,
    );
  });

  test("no stored window means no reading", () => {
    expect(
      mergeSessionView(
        { turns: [], rollup: rollup({ contextUsed: null, contextSize: null }) },
        emptyLive,
      ).sessionUsage,
    ).toBeNull();
  });
});

describe("turnRows", () => {
  const timing = (id: string, startedAt: number, extra: Partial<TurnTiming> = {}): TurnTiming => ({
    id,
    startedAt,
    endedAt: startedAt + 100,
    durationMs: 100,
    toolCalls: 2,
    stopReason: "end_turn",
    ...extra,
  });

  test("one row per turn, pairing usage with timing by id", () => {
    const rows = turnRows(
      [{ id: "a", timestamp: 1, usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } }],
      [timing("a", 1), timing("b", 2)],
    );
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(rows[0]).toMatchObject({
      durationMs: 100,
      toolCalls: 2,
      usage: { totalTokens: 3 },
      stopReason: "end_turn",
    });
    // An agent that reports no tokens still gets its row
    expect(rows[1]?.usage).toBeNull();
  });

  test("shows usage that has no timing", () => {
    const rows = turnRows(
      [
        {
          id: "orphan",
          timestamp: 5,
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
          stopReason: "cancelled",
        },
      ],
      [],
    );
    expect(rows).toEqual([
      expect.objectContaining({
        id: "orphan",
        durationMs: null,
        toolCalls: null,
        stopReason: "cancelled",
      }),
    ]);
  });

  test("carries errors, interruptions and a team turn's members", () => {
    const children = { a: [{ id: "a:geo", agentId: "claude" } as never] };
    const [row] = turnRows(
      [],
      [timing("a", 1, { error: "boom", interrupted: true, stopReason: undefined })],
      children,
    );
    expect(row).toMatchObject({ error: "boom", interrupted: true, stopReason: null });
    expect(row?.children).toHaveLength(1);
  });

  test("orders rows by time", () => {
    const rows = turnRows([], [timing("late", 9), timing("early", 1)]);
    expect(rows.map((r) => r.id)).toEqual(["early", "late"]);
  });
});

describe("a row's total, worked out from its parts (migration 013)", () => {
  const parts = {
    input: 100,
    output: 20,
    thought: 8,
    cachedRead: 300,
    cachedWrite: 40,
    thoughtInOutput: true,
    reported: 120,
  };

  test("is input, output and both sides of the cache, whatever the agent called its total", () => {
    // agy's own total would be 120: it leaves the cache out
    expect(totalTokensOf(parts)).toBe(460);
  });

  test("adds thought tokens only for an agent that counts them beside its output", () => {
    expect(totalTokensOf({ ...parts, thoughtInOutput: false })).toBe(468);
    expect(
      rowTotalTokens(row({ agent_id: "opencode", output_tokens: 20, thought_tokens: 8 })),
    ).toBe(28);
    expect(rowTotalTokens(row({ agent_id: "claude", output_tokens: 20, thought_tokens: 8 }))).toBe(
      20,
    );
    // What the row says about itself wins over the agent's usual way
    expect(
      rowTotalTokens(
        row({ agent_id: "claude", output_tokens: 20, thought_tokens: 8, thought_in_output: false }),
      ),
    ).toBe(28);
  });

  test("keeps a total that came with no parts, and is null when nothing was reported", () => {
    const none = { input: null, output: null, cachedRead: null, cachedWrite: null };
    expect(totalTokensOf({ ...parts, ...none })).toBe(120);
    expect(totalTokensOf({ ...parts, ...none, reported: null })).toBeNull();
    expect(rowTotalTokens(row({}))).toBeNull();
  });
});

describe("pending rows and what their counts cover", () => {
  const base = () => [aggregateFromRollup(rollup())];

  test("a pending turn is added by its parts, not by its agent's own total", () => {
    const [agg] = overlayPending(base(), [
      row({
        agent_id: "agy",
        input_tokens: 10,
        output_tokens: 5,
        cached_read_tokens: 100,
        total_tokens: 15,
      }),
    ]);
    expect(agg?.totalTokens).toBe(40 + 115);
  });

  test("a running total waits for the database: only it can tell what the turn used", () => {
    const [agg] = overlayPending(base(), [
      row({
        usage_scope: "session_cumulative",
        input_tokens: 830_204,
        output_tokens: 13_801,
        total_tokens: 844_005,
        duration_ms: 7000,
      }),
    ]);
    expect(agg).toMatchObject({ totalTokens: 40, inputTokens: 15, turnsCount: 3 });
  });

  test("a saved session carries its tokens by what they cost, and how many turns are partial", () => {
    const [agg] = [
      aggregateFromRollup(
        rollup({
          paidTokens: 30,
          zeroCostTokens: 8,
          unreportedCostTokens: 2,
          partialTurns: 1,
          reportedTotalTokens: 37,
        }),
      ),
    ];
    expect(agg).toMatchObject({
      paidTokens: 30,
      zeroCostTokens: 8,
      unreportedCostTokens: 2,
      partialTurns: 1,
      reportedTotalTokens: 37,
    });
  });
});

describe("what the database knows about a saved turn", () => {
  const saved = {
    id: "t1",
    partial: true,
    usageScope: "last_call",
    usageSource: "acp",
    modelExact: "gpt-5.5",
    modelCalls: 5,
    costState: "zero",
    costs: { USD: 0 },
    modelMs: 10_000,
    permissionWaitMs: 50_000,
    permissionRequests: 1,
    outputTokensPerSecond: null,
  } as unknown as TurnView;

  test("rides on the turn's row, and is absent for a turn not saved yet", () => {
    const timing = (id: string): TurnTiming => ({ id, startedAt: 1, toolCalls: 0 });
    const rows = turnRows([], [timing("t1"), timing("t2")], {}, detailsByTurn([saved]));
    expect(rows.find((r) => r.id === "t1")?.detail).toMatchObject({
      partial: true,
      usageScope: "last_call",
      modelExact: "gpt-5.5",
      modelCalls: 5,
      costState: "zero",
      costs: { USD: 0 },
      modelMs: 10_000,
      permissionWaitMs: 50_000,
    });
    expect(rows.find((r) => r.id === "t2")?.detail).toBeUndefined();
  });
});
