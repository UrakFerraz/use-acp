import { beforeEach, describe, expect, test, vi } from "vitest";
import { useAcpStore } from "../state/atoms.js";
import { endTurn, latencyStats, noteActivity, openTurnIndex, startTurn } from "../state/timing.js";
import type { SessionId, TurnTiming } from "../state/types.js";

const sid = (id: string) => id as SessionId;

const turn = (over: Partial<TurnTiming> = {}): TurnTiming => ({
  id: "t1",
  startedAt: 0,
  toolCalls: 0,
  ...over,
});

describe("openTurnIndex", () => {
  test("finds the turn still in flight", () => {
    expect(openTurnIndex([turn({ endedAt: 5 }), turn({ id: "t2" })])).toBe(1);
  });

  test("is -1 when every turn has finished", () => {
    expect(openTurnIndex([turn({ endedAt: 5 })])).toBe(-1);
    expect(openTurnIndex([])).toBe(-1);
  });
});

describe("startTurn", () => {
  test("opens a turn with no measurements yet", () => {
    const [t] = startTurn([], "a", 1000);
    expect(t).toEqual({ id: "a", startedAt: 1000, toolCalls: 0 });
  });

  test("closes a turn that never returned, rather than leaving it open forever", () => {
    // a cancel or a dropped socket means on_prompt_response never fires
    const open = startTurn([], "a", 1000);
    const next = startTurn(open, "b", 3000);

    expect(next).toHaveLength(2);
    expect(next[0]).toMatchObject({ id: "a", endedAt: 3000, durationMs: 2000, interrupted: true });
    expect(next[0]?.stopReason).toBeUndefined();
    expect(openTurnIndex(next)).toBe(1);
  });
});

describe("noteActivity", () => {
  test("times the first chunk and ignores the rest", () => {
    let timings = startTurn([], "a", 1000);
    timings = noteActivity(timings, "chunk", 1250);
    const afterFirst = timings;
    timings = noteActivity(timings, "chunk", 1900);

    expect(afterFirst[0]?.firstChunkMs).toBe(250);
    // unchanged identity, so the store can skip the re-render on every later chunk
    expect(timings).toBe(afterFirst);
  });

  test("counts tool calls", () => {
    let timings = startTurn([], "a", 0);
    timings = noteActivity(timings, "tool_call", 1);
    timings = noteActivity(timings, "tool_call", 2);
    expect(timings[0]?.toolCalls).toBe(2);
  });

  test("records nothing when no turn is open", () => {
    const closed = endTurn(startTurn([], "a", 0), { stopReason: "end_turn" }, 10);
    expect(noteActivity(closed, "chunk", 20)).toBe(closed);
  });
});

describe("endTurn", () => {
  test("closes the open turn with its duration and stop reason", () => {
    const timings = endTurn(startTurn([], "a", 1000), { stopReason: "end_turn" }, 2500);
    expect(timings[0]).toMatchObject({ endedAt: 2500, durationMs: 1500, stopReason: "end_turn" });
  });

  test("records an error instead of a stop reason", () => {
    const timings = endTurn(startTurn([], "a", 0), { error: "socket closed" }, 40);
    expect(timings[0]).toMatchObject({ durationMs: 40, error: "socket closed" });
    expect(timings[0]?.stopReason).toBeUndefined();
  });

  test("does not invent a turn when none is open", () => {
    expect(endTurn([], { stopReason: "end_turn" }, 10)).toEqual([]);
  });
});

describe("latencyStats", () => {
  const finished = (durationMs: number, over: Partial<TurnTiming> = {}) =>
    turn({ id: `t${durationMs}`, endedAt: durationMs, durationMs, ...over });

  test("summarises finished turns", () => {
    const stats = latencyStats([
      finished(100, { firstChunkMs: 10, toolCalls: 2 }),
      finished(300, { firstChunkMs: 30 }),
      finished(200, { firstChunkMs: 20, error: "boom" }),
    ]);

    expect(stats).toEqual({
      turns: 3,
      medianMs: 200,
      slowestMs: 300,
      medianFirstChunkMs: 20,
      toolCalls: 2,
      errors: 1,
    });
  });

  test("averages the middle pair for an even count", () => {
    expect(latencyStats([finished(100), finished(300)]).medianMs).toBe(200);
  });

  test("ignores a turn still in flight", () => {
    const stats = latencyStats([finished(100), turn({ id: "open", startedAt: 0 })]);
    expect(stats.turns).toBe(1);
    expect(stats.medianMs).toBe(100);
  });

  test("reports nothing rather than zero when no turn has finished", () => {
    expect(latencyStats([])).toMatchObject({
      turns: 0,
      medianMs: null,
      slowestMs: null,
      medianFirstChunkMs: null,
    });
  });
});

describe("the store slice", () => {
  beforeEach(() => {
    useAcpStore.setState({ turnTimings: {}, sessionUsage: {}, turnUsages: {} });
    vi.useFakeTimers();
  });

  test("times a turn end to end, per session", () => {
    vi.setSystemTime(1_000);
    const { startTurnTiming, noteTurnActivity, endTurnTiming } = useAcpStore.getState();

    startTurnTiming(sid("a"));
    vi.setSystemTime(1_400);
    noteTurnActivity(sid("a"), "chunk");
    noteTurnActivity(sid("a"), "tool_call");
    vi.setSystemTime(2_000);
    endTurnTiming(sid("a"), { stopReason: "end_turn" });

    const [t] = useAcpStore.getState().turnTimings[sid("a")] ?? [];
    expect(t).toMatchObject({
      durationMs: 1000,
      firstChunkMs: 400,
      toolCalls: 1,
      stopReason: "end_turn",
    });
    expect(useAcpStore.getState().turnTimings[sid("b")]).toBeUndefined();
  });

  test("clearUsageData drops timings along with the tokens", () => {
    vi.setSystemTime(0);
    useAcpStore.getState().startTurnTiming(sid("a"));
    useAcpStore.getState().clearUsageData(sid("a"));
    expect(useAcpStore.getState().turnTimings[sid("a")]).toBeUndefined();
  });
});
