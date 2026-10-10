import type { Usage, UsageUpdate } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import type { SessionId, TurnTiming, TurnUsage } from "../../src/state/types.js";
import type { Session } from "./agents.js";
import {
  aggregateTurnUsages,
  contextLevel,
  contextPercent,
  costPerMillion,
  formatAgo,
  formatCost,
  formatCosts,
  formatDuration,
  formatShare,
  formatTokenCount,
  globalMetrics,
  type ServerTotals,
  type SessionAggregates,
  sessionAggregates,
  soleCost,
  sumUsages,
  tokenParts,
  usageReporting,
} from "./usage.js";

const sid = (id: string) => id as SessionId;

let turnSeq = 0;
function turn(usage: Partial<Usage>, timestamp = 1): TurnUsage {
  turnSeq += 1;
  return {
    id: `t${turnSeq}`,
    timestamp,
    usage: { totalTokens: 0, inputTokens: 0, outputTokens: 0, ...usage } as Usage,
  };
}

function session(id: string, agentId = "claude", agentName = "Claude Code"): Session {
  return {
    id,
    agentId,
    agentName,
    createdAt: new Date(0),
    lastActiveAt: new Date(0),
  };
}

const window = (used: number, size: number, cost?: UsageUpdate["cost"]): UsageUpdate =>
  ({ used, size, ...(cost ? { cost } : {}) }) as UsageUpdate;

describe("formatTokenCount", () => {
  it("abbreviates at 10k and 1M, and spells out below that", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(9_999)).toBe("9,999");
    expect(formatTokenCount(12_345)).toBe("12.3k");
    expect(formatTokenCount(1_250_000)).toBe("1.3M");
  });

  it("does not render NaN or Infinity at the user", () => {
    expect(formatTokenCount(Number.NaN)).toBe("0");
    expect(formatTokenCount(Number.POSITIVE_INFINITY)).toBe("0");
  });
});

describe("formatCost", () => {
  it("prefixes USD with a symbol and suffixes anything else with its code", () => {
    expect(formatCost({ amount: 0.042, currency: "USD" })).toBe("$0.0420");
    expect(formatCost({ amount: 1.5, currency: "EUR" })).toBe("1.5000 EUR");
  });

  it("returns null when there is no cost to report, rather than a confident zero", () => {
    expect(formatCost(null)).toBeNull();
    expect(formatCost(undefined)).toBeNull();
    expect(formatCost({ amount: Number.NaN, currency: "USD" })).toBeNull();
  });
});

describe("contextPercent", () => {
  it("rounds used/size to a percentage", () => {
    expect(contextPercent(window(53_000, 200_000))).toBe(27);
  });

  it("returns null when the agent reports no window, instead of dividing by zero", () => {
    // agy reports token counts with no context window at all
    expect(contextPercent(window(18_000, 0))).toBeNull();
    expect(contextPercent(null)).toBeNull();
    expect(contextPercent(undefined)).toBeNull();
  });

  it("treats a zero occupancy as real data, not as missing", () => {
    expect(contextPercent(window(0, 200_000))).toBe(0);
  });
});

describe("contextLevel", () => {
  it("steps at 60 and 80", () => {
    expect(contextLevel(59)).toBe("ok");
    expect(contextLevel(60)).toBe("warn");
    expect(contextLevel(79)).toBe("warn");
    expect(contextLevel(80)).toBe("critical");
    expect(contextLevel(100)).toBe("critical");
  });
});

describe("aggregateTurnUsages", () => {
  it("sums every field across turns", () => {
    const totals = aggregateTurnUsages([
      turn({ inputTokens: 100, outputTokens: 10, totalTokens: 110 }),
      turn({ inputTokens: 200, outputTokens: 20, totalTokens: 220 }),
    ]);
    expect(totals.inputTokens).toBe(300);
    expect(totals.outputTokens).toBe(30);
    expect(totals.totalTokens).toBe(330);
  });

  it("counts an absent optional field as zero", () => {
    // claude-agent-acp never sends thoughtTokens; agy does
    const totals = aggregateTurnUsages([
      turn({ inputTokens: 1, cachedReadTokens: 5 }),
      turn({ inputTokens: 1, thoughtTokens: 7, cachedWriteTokens: null }),
    ]);
    expect(totals.thoughtTokens).toBe(7);
    expect(totals.cachedReadTokens).toBe(5);
    expect(totals.cachedWriteTokens).toBe(0);
  });

  it("does not let one malformed turn poison the totals", () => {
    // PromptResponse.usage is never zod-validated on the client path
    const totals = aggregateTurnUsages([
      turn({ inputTokens: 100, totalTokens: 100 }),
      turn({ inputTokens: "nope" as unknown as number, totalTokens: Number.NaN }),
    ]);
    expect(totals.inputTokens).toBe(100);
    expect(totals.totalTokens).toBe(100);
  });

  it("is all zeroes for a session that has not run a turn", () => {
    expect(aggregateTurnUsages([])).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      totalTokens: 0,
    });
  });
});

describe("sessionAggregates", () => {
  it("joins the demo's session list with the usage store", () => {
    const [row] = sessionAggregates(
      [session("s1")],
      { [sid("s1")]: window(50, 200, { amount: 0.5, currency: "USD" }) },
      { [sid("s1")]: [turn({ inputTokens: 10, totalTokens: 12 })] },
    );
    expect(row).toMatchObject({
      sessionId: "s1",
      agentName: "Claude Code",
      turnsCount: 1,
      inputTokens: 10,
      contextPercent: 25,
      hasUsage: true,
    });
  });

  it("keeps a session that only the usage store knows about", () => {
    // the store outlives the demo's list across a reconnect
    const rows = sessionAggregates([], {}, { [sid("orphan")]: [turn({ totalTokens: 9 })] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sessionId: "orphan", agentId: undefined, totalTokens: 9 });
  });

  it("lists a known session that has not reported anything yet", () => {
    const [row] = sessionAggregates([session("s1")], {}, {});
    expect(row).toMatchObject({ turnsCount: 0, contextPercent: null, hasUsage: false });
  });

  it("does not duplicate a session present in every source", () => {
    const rows = sessionAggregates(
      [session("s1")],
      { [sid("s1")]: window(1, 2) },
      { [sid("s1")]: [] },
    );
    expect(rows).toHaveLength(1);
  });
});

describe("globalMetrics", () => {
  const rows = (...specs: Array<Parameters<typeof sessionAggregates>>) =>
    specs.flatMap((s) => sessionAggregates(...s));

  it("adds up tokens across sessions", () => {
    const stats = rows(
      [[session("s1")], {}, { [sid("s1")]: [turn({ inputTokens: 100, totalTokens: 100 })] }],
      [[session("s2")], {}, { [sid("s2")]: [turn({ inputTokens: 50, totalTokens: 50 })] }],
    );
    const m = globalMetrics(stats);
    expect(m.inputTokens).toBe(150);
    expect(m.totalTokens).toBe(150);
    expect(m.activeSessionsCount).toBe(2);
  });

  it("totals cost when every session reports the same currency", () => {
    const stats = rows(
      [[session("s1")], { [sid("s1")]: window(1, 2, { amount: 0.25, currency: "USD" }) }, {}],
      [[session("s2")], { [sid("s2")]: window(1, 2, { amount: 0.75, currency: "USD" }) }, {}],
    );
    expect(globalMetrics(stats).totalCost).toEqual({ amount: 1, currency: "USD" });
  });

  it("refuses to add different currencies together", () => {
    const stats = rows(
      [[session("s1")], { [sid("s1")]: window(1, 2, { amount: 1, currency: "USD" }) }, {}],
      [[session("s2")], { [sid("s2")]: window(1, 2, { amount: 2, currency: "EUR" }) }, {}],
    );
    const m = globalMetrics(stats);
    expect(m.totalCost).toBeNull();
    expect(m.costsByCurrency).toEqual({ USD: 1, EUR: 2 });
  });

  it("counts no window near its limit when no agent reported a window", () => {
    // every agent in the room is agy or opencode
    const stats = rows([[session("s1")], { [sid("s1")]: window(18_000, 0) }, {}]);
    expect(globalMetrics(stats)).toMatchObject({ contextsTotal: 1, contextsNearLimit: 0 });
  });

  it("counts the sessions whose fullest window is critical", () => {
    const stats = rows(
      [[session("s1")], { [sid("s1")]: window(20, 100) }, {}],
      [[session("s2")], { [sid("s2")]: window(90, 100) }, {}],
    );
    expect(globalMetrics(stats)).toMatchObject({ contextsTotal: 2, contextsNearLimit: 1 });
  });

  it("a team session counts every window, and its fullest one, from the server", () => {
    const [team] = rows([[session("s1")], { [sid("s1")]: window(10, 100) }, {}]);
    const stats = [{ ...(team as SessionAggregates), contexts: 3, peakContextPercent: 85 }];
    expect(globalMetrics(stats)).toMatchObject({ contextsTotal: 3, contextsNearLimit: 1 });
  });

  it("given every window's view, counts the windows themselves", () => {
    const stats = rows([[session("s1")], {}, {}]);
    const m = globalMetrics(stats, [
      { percent: 95 },
      { percent: 81 },
      { percent: 10 },
      { percent: null },
    ]);
    expect(m).toMatchObject({ contextsTotal: 4, contextsNearLimit: 2 });
  });

  it("works the cache hit rate out from input + cache when the tab is all there is", () => {
    const stats = rows([
      [session("s1")],
      {},
      { [sid("s1")]: [turn({ inputTokens: 300, cachedReadTokens: 100, cachedWriteTokens: 100 })] },
    ]);
    expect(globalMetrics(stats)).toMatchObject({ promptTokens: 500, cacheHitRate: 20 });
  });

  it("takes the server's prompt tokens when it has them", () => {
    const [saved] = rows([
      [session("s1")],
      {},
      { [sid("s1")]: [turn({ inputTokens: 100, cachedReadTokens: 25 })] },
    ]);
    const m = globalMetrics([{ ...(saved as SessionAggregates), promptTokens: 200 }]);
    expect(m).toMatchObject({ promptTokens: 200, cacheHitRate: 13 });
  });

  it("has no rate, rather than NaN, when nothing was prompted", () => {
    expect(globalMetrics([]).cacheHitRate).toBeNull();
    expect(globalMetrics([]).totalCost).toBeNull();
    expect(globalMetrics([]).activeSessionsCount).toBe(0);
  });
});

describe("globalMetrics over what the database worked out", () => {
  const saved = (id: string, extra: Partial<SessionAggregates>): SessionAggregates => ({
    ...(sessionAggregates(
      [session(id)],
      {},
      {
        [sid(id)]: [turn({ inputTokens: 100, totalTokens: 100 })],
      },
    )[0] as SessionAggregates),
    ...extra,
  });

  it("adds up tokens by what they cost, and the turns counted only by their last call", () => {
    const m = globalMetrics([
      saved("s1", {
        paidTokens: 60,
        zeroCostTokens: 30,
        unreportedCostTokens: 10,
        partialTurns: 2,
      }),
      saved("s2", { zeroCostTokens: 100 }),
      // A session this tab alone knows about has none of these yet
      saved("s3", {}),
    ]);
    expect(m).toMatchObject({
      paidTokens: 60,
      zeroCostTokens: 130,
      unreportedCostTokens: 10,
      partialTurns: 2,
    });
  });

  it("takes the median turn from the agents' own time when the database gives it", () => {
    const withModelTime = (id: string, medianMs: number, medianModelMs: number) => {
      const base = saved(id, {});
      return { ...base, latency: { ...base.latency, turns: 1, medianMs, medianModelMs } };
    };
    const m = globalMetrics([withModelTime("s1", 60_000, 10_000), withModelTime("s2", 4000, 4000)]);
    expect(m.medianLatencyMs).toBe(4000);
    expect(m.medianModelMs).toBe(4000);
    expect(globalMetrics([saved("s1", {})]).medianModelMs).toBeNull();
  });

  const server: ServerTotals = {
    sessions: 500,
    inputTokens: 9000,
    outputTokens: 900,
    thoughtTokens: 90,
    cachedReadTokens: 9,
    cachedWriteTokens: 1,
    totalTokens: 9910,
    promptTokens: 9010,
    toolCalls: 77,
    errors: 7,
    costsByCurrency: { USD: 12.5 },
    paidTokens: 9000,
    zeroCostTokens: 900,
    unreportedCostTokens: 10,
    partialTurns: 3,
  };

  it("uses the database's own totals when the list was cut off before all the sessions", () => {
    const m = globalMetrics([saved("s1", {}), saved("s2", {})], undefined, server);
    expect(m).toMatchObject({
      totalTokens: 9910,
      inputTokens: 9000,
      promptTokens: 9010,
      zeroCostTokens: 900,
      partialTurns: 3,
      toolCalls: 77,
      errors: 7,
      totalCost: { amount: 12.5, currency: "USD" },
    });
  });

  it("keeps summing the list when it holds every session, pending rows and all", () => {
    const m = globalMetrics([saved("s1", {}), saved("s2", {})], undefined, {
      ...server,
      sessions: 2,
    });
    expect(m.totalTokens).toBe(200);
    expect(m.zeroCostTokens).toBe(0);
  });

  it("counts the root turns of the list, or the database's when the list was cut off", () => {
    const list = [saved("s1", {}), saved("s2", { turnsCount: 4 })];
    expect(globalMetrics(list).turns).toBe(5);
    expect(globalMetrics(list, undefined, { ...server, turns: 1200 }).turns).toBe(1200);
    // A backend older than the client sends no turn count: the list's is all there is
    expect(globalMetrics(list, undefined, server).turns).toBe(5);
  });
});

describe("tokenParts", () => {
  const usage = (parts: Partial<Parameters<typeof tokenParts>[0]>) => ({
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    totalTokens: 0,
    ...parts,
  });

  it("splits a usage into parts that add up, in the order a prompt is billed", () => {
    const parts = tokenParts(
      usage({
        inputTokens: 100,
        cachedReadTokens: 600,
        cachedWriteTokens: 100,
        outputTokens: 200,
        // Inside output, as codex, agy and claude count it
        thoughtTokens: 150,
        totalTokens: 1000,
      }),
    );
    expect(parts.map((p) => [p.kind, p.tokens, p.share])).toEqual([
      ["input", 100, 0.1],
      ["cachedRead", 600, 0.6],
      ["cachedWrite", 100, 0.1],
      ["output", 200, 0.2],
    ]);
  });

  it("gives thinking a part of its own only where it was counted beside output", () => {
    const parts = tokenParts(
      usage({ inputTokens: 100, outputTokens: 50, thoughtTokens: 50, totalTokens: 200 }),
    );
    expect(parts.at(-1)).toMatchObject({ kind: "thought", tokens: 50, share: 0.25 });
    expect(parts.reduce((sum, p) => sum + p.tokens, 0)).toBe(200);
  });

  it("never lets a total the agent made up invent thinking that was not reported", () => {
    const parts = tokenParts(usage({ inputTokens: 100, thoughtTokens: 10, totalTokens: 5000 }));
    expect(parts.at(-1)).toMatchObject({ kind: "thought", tokens: 10 });
    expect(tokenParts(usage({ inputTokens: 100, totalTokens: 5000 }))).toHaveLength(4);
  });

  it("has no shares when there are no tokens, and survives a count that is not a number", () => {
    expect(tokenParts(usage({})).every((p) => p.share === null)).toBe(true);
    const parts = tokenParts(usage({ inputTokens: Number.NaN, outputTokens: 10, totalTokens: 10 }));
    expect(parts.map((p) => p.tokens)).toEqual([0, 0, 0, 10]);
  });
});

describe("formatShare", () => {
  it("rounds to a percentage, without calling a small share nothing", () => {
    expect(formatShare(0.424)).toBe("42%");
    expect(formatShare(1)).toBe("100%");
    expect(formatShare(0.001)).toBe("<1%");
    expect(formatShare(0)).toBe("0%");
    expect(formatShare(null)).toBe("—");
  });
});

describe("costPerMillion", () => {
  it("is the cost over the tokens that were paid for", () => {
    expect(costPerMillion({ amount: 3, currency: "USD" }, 2_000_000)).toEqual({
      amount: 1.5,
      currency: "USD",
    });
  });

  it("is unknown, not zero, when nothing was paid or no cost was reported", () => {
    expect(costPerMillion({ amount: 3, currency: "USD" }, 0)).toBeNull();
    expect(costPerMillion({ amount: 3, currency: "USD" }, undefined)).toBeNull();
    expect(costPerMillion(null, 1000)).toBeNull();
  });
});

describe("soleCost", () => {
  it("is the cost when there is exactly one currency", () => {
    expect(soleCost({ USD: 2 })).toEqual({ amount: 2, currency: "USD" });
    expect(soleCost({})).toBeNull();
    expect(soleCost(undefined)).toBeNull();
    expect(soleCost({ USD: 2, EUR: 1 })).toBeNull();
  });
});

describe("sumUsages", () => {
  it("adds usages up kind by kind", () => {
    const one = {
      inputTokens: 1,
      outputTokens: 2,
      thoughtTokens: 3,
      cachedReadTokens: 4,
      cachedWriteTokens: 5,
      totalTokens: 12,
    };
    expect(sumUsages([one, one])).toEqual({
      inputTokens: 2,
      outputTokens: 4,
      thoughtTokens: 6,
      cachedReadTokens: 8,
      cachedWriteTokens: 10,
      totalTokens: 24,
    });
    expect(sumUsages([]).totalTokens).toBe(0);
  });
});

describe("usageReporting", () => {
  const stats = (contextPercent: number | null, hasUsage: boolean) => ({
    contextPercent,
    hasUsage,
  });

  it("waits while a fresh session has done nothing", () => {
    expect(usageReporting(false, stats(null, false))).toBe("waiting");
  });

  it("calls an agent silent once it has run without reporting anything", () => {
    // opencode
    expect(usageReporting(true, stats(null, false))).toBe("silent");
  });

  it("distinguishes tokens-without-a-window from a full report", () => {
    expect(usageReporting(true, stats(null, true))).toBe("tokens"); // agy
    expect(usageReporting(true, stats(42, true))).toBe("full"); // Claude Code
  });
});

describe("latency in the rollups", () => {
  const timing = (durationMs: number, over: Partial<TurnTiming> = {}): TurnTiming => ({
    id: `x${durationMs}`,
    startedAt: 0,
    endedAt: durationMs,
    durationMs,
    toolCalls: 0,
    ...over,
  });

  it("carries a session's timing even when it reports no tokens at all", () => {
    // opencode: no usage_update, no PromptResponse.usage, but turns still take time
    const [row] = sessionAggregates(
      [session("s1", "opencode", "opencode")],
      {},
      {},
      {
        [sid("s1")]: [timing(1200, { toolCalls: 3 })],
      },
    );
    expect(row?.hasUsage).toBe(false);
    expect(row?.latency).toMatchObject({ turns: 1, medianMs: 1200, toolCalls: 3 });
  });

  it("counts a token-less but timed session as active", () => {
    const stats = sessionAggregates([session("s1")], {}, {}, { [sid("s1")]: [timing(500)] });
    expect(globalMetrics(stats).activeSessionsCount).toBe(1);
  });

  it("takes the median of each session's median, not of every turn", () => {
    const stats = [
      ...sessionAggregates(
        [session("s1")],
        {},
        {},
        {
          [sid("s1")]: [timing(100), timing(100), timing(100)],
        },
      ),
      ...sessionAggregates([session("s2")], {}, {}, { [sid("s2")]: [timing(900)] }),
    ];
    // a chatty fast session does not outvote a slow quiet one
    expect(globalMetrics(stats).medianLatencyMs).toBe(100);
  });

  it("totals tool calls and errors across sessions", () => {
    const stats = [
      ...sessionAggregates(
        [session("s1")],
        {},
        {},
        {
          [sid("s1")]: [timing(10, { toolCalls: 2, error: "boom" })],
        },
      ),
      ...sessionAggregates(
        [session("s2")],
        {},
        {},
        { [sid("s2")]: [timing(20, { toolCalls: 5 })] },
      ),
    ];
    const m = globalMetrics(stats);
    expect(m.toolCalls).toBe(7);
    expect(m.errors).toBe(1);
  });

  it("reports no latency when nothing has been timed", () => {
    expect(globalMetrics([]).medianLatencyMs).toBeNull();
  });
});

describe("formatDuration", () => {
  it("scales the unit to the magnitude", () => {
    expect(formatDuration(840)).toBe("840ms");
    expect(formatDuration(4210)).toBe("4.2s");
    expect(formatDuration(187_000)).toBe("3m 07s");
  });

  it("returns null for a duration that is not one", () => {
    expect(formatDuration(undefined)).toBeNull();
    expect(formatDuration(-1)).toBeNull();
    expect(formatDuration(Number.NaN)).toBeNull();
  });
});

describe("formatAgo", () => {
  it("says just now for a moment ago, and never a negative time", () => {
    expect(formatAgo(0)).toBe("just now");
    expect(formatAgo(4_999)).toBe("just now");
    expect(formatAgo(-5_000)).toBe("just now");
  });

  it("counts seconds, then minutes, then hours", () => {
    expect(formatAgo(5_000)).toBe("5s ago");
    expect(formatAgo(59_999)).toBe("59s ago");
    expect(formatAgo(60_000)).toBe("1m ago");
    expect(formatAgo(3_599_000)).toBe("59m ago");
    expect(formatAgo(3_600_000)).toBe("1h ago");
    expect(formatAgo(7 * 3_600_000)).toBe("7h ago");
  });

  it("counts days once it has been two of them", () => {
    expect(formatAgo(47 * 3_600_000)).toBe("47h ago");
    expect(formatAgo(75 * 3_600_000)).toBe("3d ago");
  });
});

describe("formatCosts", () => {
  it("formats each currency apart, and says nothing when there is nothing", () => {
    expect(formatCosts({ USD: 0.5, EUR: 1 })).toBe("$0.5000 · 1.0000 EUR");
    expect(formatCosts({})).toBeNull();
    expect(formatCosts(null)).toBeNull();
  });
});
