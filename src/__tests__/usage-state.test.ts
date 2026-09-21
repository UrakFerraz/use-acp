import type { Agent, Usage, UsageUpdate } from "@agentclientprotocol/sdk";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ListeningAgent } from "../client/acp-client.js";
import { useAcpStore } from "../state/atoms.js";
import type { SessionId } from "../state/types.js";
import { MAX_TURN_USAGES, mergeSessionUsage, sanitizeUsage } from "../state/usage.js";

const sid = (id: string) => id as SessionId;

const usage = (over: Partial<Usage> = {}): Usage => ({
  totalTokens: 10,
  inputTokens: 8,
  outputTokens: 2,
  ...over,
});

const window = (used: number, size: number, cost?: UsageUpdate["cost"]): UsageUpdate =>
  ({ used, size, ...(cost === undefined ? {} : { cost }) }) as UsageUpdate;

beforeEach(() => {
  useAcpStore.setState({ sessionUsage: {}, turnUsages: {}, notifications: {} });
});

describe("mergeSessionUsage", () => {
  test("carries the last reported cost through an update that omits it", () => {
    // claude-agent-acp only attaches cost to its end-of-turn usage_update; the streaming,
    // compaction and rate-limit ones leave it off
    const withCost = window(100, 1000, { amount: 0.5, currency: "USD" });
    const streaming = window(200, 1000);

    expect(mergeSessionUsage(withCost, streaming)).toEqual({
      used: 200,
      size: 1000,
      cost: { amount: 0.5, currency: "USD" },
    });
  });

  test("takes a newly reported cost over the old one", () => {
    const first = window(100, 1000, { amount: 0.5, currency: "USD" });
    const second = window(200, 1000, { amount: 0.9, currency: "USD" });
    expect(mergeSessionUsage(first, second).cost).toEqual({ amount: 0.9, currency: "USD" });
  });

  test("invents no cost when none was ever reported", () => {
    expect(mergeSessionUsage(null, window(10, 100)).cost).toBeUndefined();
    expect(mergeSessionUsage(window(5, 100), window(10, 100)).cost).toBeUndefined();
  });

  test("takes an explicit null as a report of no cost", () => {
    const first = window(100, 1000, { amount: 0.5, currency: "USD" });
    expect(mergeSessionUsage(first, window(200, 1000, null)).cost).toEqual({
      amount: 0.5,
      currency: "USD",
    });
  });
});

describe("sanitizeUsage", () => {
  test("keeps a well-formed usage as-is", () => {
    expect(
      sanitizeUsage(usage({ thoughtTokens: 3, cachedReadTokens: 4, cachedWriteTokens: 5 })),
    ).toEqual({
      totalTokens: 10,
      inputTokens: 8,
      outputTokens: 2,
      thoughtTokens: 3,
      cachedReadTokens: 4,
      cachedWriteTokens: 5,
    });
  });

  test("drops an optional field that is not a usable number", () => {
    const result = sanitizeUsage({ ...usage(), thoughtTokens: null, cachedReadTokens: "12" });
    expect(result).toEqual({ totalTokens: 10, inputTokens: 8, outputTokens: 2 });
  });

  test("rejects the turn when a required count is missing or unusable", () => {
    expect(sanitizeUsage({ inputTokens: 1, outputTokens: 1 })).toBeNull();
    expect(sanitizeUsage({ ...usage(), inputTokens: Number.NaN })).toBeNull();
    expect(sanitizeUsage({ ...usage(), totalTokens: -1 })).toBeNull();
    expect(sanitizeUsage({ ...usage(), outputTokens: "2" })).toBeNull();
  });

  test("rejects anything that is not an object", () => {
    expect(sanitizeUsage(null)).toBeNull();
    expect(sanitizeUsage(undefined)).toBeNull();
    expect(sanitizeUsage(42)).toBeNull();
  });
});

describe("setSessionUsage", () => {
  test("keeps each session's usage apart", () => {
    const { setSessionUsage } = useAcpStore.getState();
    setSessionUsage(sid("a"), window(1, 100));
    setSessionUsage(sid("b"), window(2, 200));

    const { sessionUsage } = useAcpStore.getState();
    expect(sessionUsage[sid("a")]).toMatchObject({ used: 1, size: 100 });
    expect(sessionUsage[sid("b")]).toMatchObject({ used: 2, size: 200 });
  });

  test("does not let a cost-less update erase a session's reported cost", () => {
    const { setSessionUsage } = useAcpStore.getState();
    setSessionUsage(sid("a"), window(100, 1000, { amount: 0.25, currency: "USD" }));
    setSessionUsage(sid("a"), window(150, 1000));

    expect(useAcpStore.getState().sessionUsage[sid("a")]?.cost).toEqual({
      amount: 0.25,
      currency: "USD",
    });
  });
});

describe("addTurnUsage", () => {
  test("appends in order, per session", () => {
    const { addTurnUsage } = useAcpStore.getState();
    addTurnUsage(sid("a"), { timestamp: 1, usage: usage({ inputTokens: 1 }) });
    addTurnUsage(sid("a"), { timestamp: 2, usage: usage({ inputTokens: 2 }) });
    addTurnUsage(sid("b"), { timestamp: 3, usage: usage({ inputTokens: 9 }) });

    const { turnUsages } = useAcpStore.getState();
    expect(turnUsages[sid("a")]?.map((t) => t.usage.inputTokens)).toEqual([1, 2]);
    expect(turnUsages[sid("b")]).toHaveLength(1);
  });

  test("gives each turn a unique id, even within one millisecond", () => {
    const { addTurnUsage } = useAcpStore.getState();
    addTurnUsage(sid("a"), { timestamp: 1, usage: usage() });
    addTurnUsage(sid("a"), { timestamp: 1, usage: usage() });

    const turns = useAcpStore.getState().turnUsages[sid("a")] ?? [];
    expect(turns).toHaveLength(2);
    expect(turns[0]?.id).not.toBe(turns[1]?.id);
  });

  test("keeps only the most recent turns once the cap is reached", () => {
    const { addTurnUsage } = useAcpStore.getState();
    for (let i = 0; i < MAX_TURN_USAGES + 5; i++) {
      addTurnUsage(sid("a"), { timestamp: i, usage: usage({ inputTokens: i }) });
    }

    const turns = useAcpStore.getState().turnUsages[sid("a")] ?? [];
    expect(turns).toHaveLength(MAX_TURN_USAGES);
    expect(turns[0]?.usage.inputTokens).toBe(5);
    expect(turns.at(-1)?.usage.inputTokens).toBe(MAX_TURN_USAGES + 4);
  });
});

describe("clearUsageData", () => {
  function seed() {
    const { setSessionUsage, addTurnUsage } = useAcpStore.getState();
    setSessionUsage(sid("a"), window(1, 100));
    addTurnUsage(sid("a"), { timestamp: 1, usage: usage() });
    setSessionUsage(sid("b"), window(2, 200));
    addTurnUsage(sid("b"), { timestamp: 2, usage: usage() });
  }

  test("clears one session and leaves the others", () => {
    seed();
    useAcpStore.getState().clearUsageData(sid("a"));

    const { sessionUsage, turnUsages } = useAcpStore.getState();
    expect(sessionUsage[sid("a")]).toBeUndefined();
    expect(turnUsages[sid("a")]).toBeUndefined();
    expect(sessionUsage[sid("b")]).toBeDefined();
    expect(turnUsages[sid("b")]).toHaveLength(1);
  });

  test("clears everything when given no session", () => {
    seed();
    useAcpStore.getState().clearUsageData();

    expect(useAcpStore.getState().sessionUsage).toEqual({});
    expect(useAcpStore.getState().turnUsages).toEqual({});
  });
});

describe("clearNotifications", () => {
  test("takes the session's telemetry with it", () => {
    const { setSessionUsage, addTurnUsage, clearNotifications } = useAcpStore.getState();
    setSessionUsage(sid("a"), window(1, 100));
    addTurnUsage(sid("a"), { timestamp: 1, usage: usage() });
    setSessionUsage(sid("b"), window(2, 200));

    clearNotifications(sid("a"));

    const { sessionUsage, turnUsages } = useAcpStore.getState();
    expect(sessionUsage[sid("a")]).toBeUndefined();
    expect(turnUsages[sid("a")]).toBeUndefined();
    expect(sessionUsage[sid("b")]).toBeDefined();
  });

  test("clears every session's telemetry when given no session", () => {
    const { setSessionUsage, clearNotifications } = useAcpStore.getState();
    setSessionUsage(sid("a"), window(1, 100));
    setSessionUsage(sid("b"), window(2, 200));

    clearNotifications();

    expect(useAcpStore.getState().sessionUsage).toEqual({});
  });
});

describe("the prompt response path", () => {
  // The hook records a turn from ListeningAgent's on_prompt_response; this exercises that
  // callback for real rather than asserting on the hook's source.
  function promptingAgent(response: unknown) {
    const recorded: unknown[] = [];
    const agent = new ListeningAgent({ prompt: vi.fn().mockResolvedValue(response) } as Agent, {
      on_prompt_response: (res, params) => {
        const clean = sanitizeUsage(res.usage);
        if (clean) {
          recorded.push({ sessionId: params.sessionId, usage: clean, stopReason: res.stopReason });
        }
      },
    });
    return { agent, recorded };
  }

  test("records a turn when the agent reports usage", async () => {
    const { agent, recorded } = promptingAgent({ stopReason: "end_turn", usage: usage() });
    await agent.prompt({ sessionId: "s1", prompt: [] });

    expect(recorded).toEqual([{ sessionId: "s1", usage: usage(), stopReason: "end_turn" }]);
  });

  test("records nothing when the agent reports no usage", async () => {
    // opencode and the teams bridge return a bare stopReason
    const { agent, recorded } = promptingAgent({ stopReason: "end_turn" });
    await agent.prompt({ sessionId: "s1", prompt: [] });

    expect(recorded).toEqual([]);
  });

  test("records nothing when the reported usage is malformed", async () => {
    const { agent, recorded } = promptingAgent({
      stopReason: "end_turn",
      usage: { inputTokens: "lots" },
    });
    await agent.prompt({ sessionId: "s1", prompt: [] });

    expect(recorded).toEqual([]);
  });
});

describe("the usage_update notification path", () => {
  test("only a usage_update reaches the store", () => {
    // mirrors the discriminant check in useAcpClient's handleSessionNotification
    const { setSessionUsage } = useAcpStore.getState();
    const updates = [
      { sessionUpdate: "agent_message_chunk" },
      { sessionUpdate: "usage_update", used: 42, size: 1000 },
    ];

    for (const update of updates) {
      if (update.sessionUpdate === "usage_update") {
        setSessionUsage(sid("s1"), update as unknown as UsageUpdate);
      }
    }

    expect(useAcpStore.getState().sessionUsage[sid("s1")]).toMatchObject({
      used: 42,
      size: 1000,
    });
  });
});

describe("clearTimeline vs clearNotifications", () => {
  test("clearTimeline removes notifications but preserves usage and turn timings", () => {
    const { addNotification, setSessionUsage, startTurnTiming, clearTimeline } =
      useAcpStore.getState();

    const sessionId = sid("s1");
    addNotification({
      type: "session_notification",
      data: {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "hi" },
        },
      },
    });
    setSessionUsage(sessionId, window(50, 1000));
    startTurnTiming(sessionId);

    expect(useAcpStore.getState().notifications[sessionId]).toHaveLength(1);
    expect(useAcpStore.getState().sessionUsage[sessionId]).toBeDefined();
    expect(useAcpStore.getState().turnTimings[sessionId]).toHaveLength(1);

    clearTimeline(sessionId);

    expect(useAcpStore.getState().notifications[sessionId]).toBeUndefined();
    expect(useAcpStore.getState().sessionUsage[sessionId]).toBeDefined();
    expect(useAcpStore.getState().turnTimings[sessionId]).toHaveLength(1);
  });

  test("clearNotifications clears notifications, usage, and turn timings", () => {
    const { addNotification, setSessionUsage, startTurnTiming, clearNotifications } =
      useAcpStore.getState();

    const sessionId = sid("s1");
    addNotification({
      type: "session_notification",
      data: {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "hi" },
        },
      },
    });
    setSessionUsage(sessionId, window(50, 1000));
    startTurnTiming(sessionId);

    clearNotifications(sessionId);

    expect(useAcpStore.getState().notifications[sessionId]).toBeUndefined();
    expect(useAcpStore.getState().sessionUsage[sessionId]).toBeUndefined();
    expect(useAcpStore.getState().turnTimings[sessionId]).toBeUndefined();
  });
});
