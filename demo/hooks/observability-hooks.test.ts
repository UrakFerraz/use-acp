import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type {
  FiltersResponse,
  SessionRollup,
  SessionsResponse,
  SummaryResponse,
  TurnsResponse,
  TurnView,
} from "../../backend/src/contract.ts";
import type { ObservabilityClient, ObservabilityReporter } from "../lib/observability-api.js";
import type { ObservabilityEventRow } from "../lib/observability-events.js";
import { useObservabilityHistory, usePendingRows } from "./use-observability-history.js";
import { useSessionHistory } from "./use-session-history.js";

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function renderHook<P, R>(hook: (props: P) => R, initialProps: P) {
  const result: { current: R } = {} as { current: R };
  const container = document.createElement("div");
  const root = createRoot(container);
  function Probe({ props }: { props: P }) {
    result.current = hook(props);
    return null;
  }
  act(() => {
    root.render(createElement(Probe, { props: initialProps }));
  });
  return {
    result,
    rerender: async (props: P) => {
      await act(async () => {
        root.render(createElement(Probe, { props }));
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

/** Let promises settle, and any timers due, inside act */
async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function rollup(sessionId: string): SessionRollup {
  return {
    sessionId,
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
    costsByCurrency: {},
    firstAt: "2026-09-20T10:00:00.000Z",
    lastAt: "2026-09-20T10:00:00.000Z",
    turnsCount: 1,
    reportingTurns: 1,
    inputTokens: 1,
    outputTokens: 1,
    thoughtTokens: 0,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    totalTokens: 2,
    contextUsed: null,
    contextSize: null,
    cost: null,
    hasUsage: true,
    latency: {
      turns: 1,
      medianMs: 1,
      slowestMs: 1,
      medianFirstChunkMs: null,
      toolCalls: 0,
      errors: 0,
    },
  };
}

const sessionsOf = (...ids: string[]): SessionsResponse => ({ sessions: ids.map(rollup) });
const summaryOf = (groupBy: SummaryResponse["groupBy"] = "agent"): SummaryResponse => ({
  groupBy,
  groups: [],
});
const OPTIONS: FiltersResponse = {
  agents: [{ id: "claude", name: "Claude Code ACP" }],
  models: ["sonnet"],
  harnesses: ["direct"],
  vendors: ["anthropic"],
  efforts: [],
};

function turn(id: string, sessionId = "s1"): TurnView {
  return {
    id,
    sessionId,
    agentId: "claude",
    agentName: "Claude Code ACP",
    model: "sonnet",
    occurredAt: "2026-09-20T10:00:00.000Z",
    startedAt: "2026-09-20T09:59:59.000Z",
    endedAt: "2026-09-20T10:00:00.000Z",
    durationMs: 1000,
    firstChunkMs: null,
    toolCalls: 0,
    stopReason: "end_turn",
    error: null,
    interrupted: false,
    attributes: {},
    children: [],
    inputTokens: 1,
    outputTokens: 1,
    thoughtTokens: null,
    cachedReadTokens: null,
    cachedWriteTokens: null,
    totalTokens: 2,
  };
}

function makeClient(overrides: Partial<ObservabilityClient> = {}) {
  const client = {
    sessions: vi.fn(async () => sessionsOf("s1")),
    summary: vi.fn(async (groupBy) => summaryOf(groupBy)),
    turns: vi.fn(async (): Promise<TurnsResponse> => ({ turns: [], nextCursor: null })),
    filters: vi.fn(async () => OPTIONS),
    ...overrides,
  } as ObservabilityClient & { [K in keyof ObservabilityClient]: ReturnType<typeof vi.fn> };
  return client;
}

function makeReporter() {
  const savedListeners = new Set<() => void>();
  const pendingListeners = new Set<() => void>();
  let pending: ObservabilityEventRow[] = [];
  const reporter = {
    subscribe: (l: () => void) => {
      savedListeners.add(l);
      return () => savedListeners.delete(l);
    },
    subscribePending: (l: () => void) => {
      pendingListeners.add(l);
      return () => pendingListeners.delete(l);
    },
    pending: () => pending,
  } as unknown as ObservabilityReporter;
  return {
    reporter,
    emitSaved: () => {
      for (const l of [...savedListeners]) l();
    },
    setPending: (rows: ObservabilityEventRow[]) => {
      pending = rows;
      for (const l of [...pendingListeners]) l();
    },
  };
}

type Filters = { agentId?: string; model?: string; groupBy: "agent" | "model" };

describe("useObservabilityHistory", () => {
  test("loads sessions, the summary and the filter options", async () => {
    const client = makeClient();
    const { result, unmount } = renderHook(
      (p: { agentId?: string }) =>
        useObservabilityHistory({
          ...p,
          groupBy: "agent",
          client,
          reporter: makeReporter().reporter,
        }),
      { agentId: "claude" },
    );
    expect(result.current.status).toBe("loading");
    await settle();

    expect(result.current.status).toBe("ok");
    expect(result.current.sessions?.map((s) => s.sessionId)).toEqual(["s1"]);
    expect(result.current.summary?.groupBy).toBe("agent");
    expect(result.current.options).toEqual(OPTIONS);
    expect(result.current.lastUpdatedAt).not.toBeNull();
    expect(client.sessions.mock.calls[0]?.[0]).toEqual({ agentId: "claude", model: undefined });
    expect(client.summary.mock.calls[0]?.[0]).toBe("agent");
    await unmount();
  });

  test("goes offline, with no data, when the backend cannot be reached", async () => {
    const client = makeClient({ sessions: vi.fn().mockRejectedValue(new TypeError("down")) });
    const { result, unmount } = renderHook(
      () =>
        useObservabilityHistory({ groupBy: "agent", client, reporter: makeReporter().reporter }),
      {},
    );
    await settle();

    expect(result.current.status).toBe("offline");
    expect(result.current.sessions).toBeNull();
    expect(result.current.summary).toBeNull();
    await unmount();
  });

  test("remembers when it last succeeded, so offline can say how stale it is", async () => {
    const client = makeClient();
    const { result, unmount } = renderHook(
      () =>
        useObservabilityHistory({
          groupBy: "agent",
          client,
          reporter: makeReporter().reporter,
          pollMs: 1000,
        }),
      {},
    );
    await settle();
    const at = result.current.lastUpdatedAt;
    expect(at).not.toBeNull();

    client.sessions.mockRejectedValue(new TypeError("down"));
    await settle(1000);
    expect(result.current.status).toBe("offline");
    expect(result.current.lastUpdatedAt).toBe(at);
    await unmount();
  });

  test("recovers on its own when the backend comes back", async () => {
    const client = makeClient({
      sessions: vi
        .fn()
        .mockRejectedValueOnce(new TypeError("down"))
        .mockResolvedValue(sessionsOf("s1")),
    });
    const { result, unmount } = renderHook(
      () =>
        useObservabilityHistory({
          groupBy: "agent",
          client,
          reporter: makeReporter().reporter,
          pollMs: 5000,
        }),
      {},
    );
    await settle();
    expect(result.current.status).toBe("offline");

    await settle(5000);
    expect(result.current.status).toBe("ok");
    await unmount();
  });

  test("refetches when the filters or the grouping change", async () => {
    const client = makeClient();
    const reporter = makeReporter().reporter;
    const { rerender, unmount } = renderHook(
      (p: Filters) => useObservabilityHistory({ ...p, client, reporter }),
      { groupBy: "agent" } as Filters,
    );
    await settle();
    expect(client.sessions).toHaveBeenCalledTimes(1);

    await rerender({ agentId: "claude", groupBy: "agent" });
    await settle();
    expect(client.sessions).toHaveBeenCalledTimes(2);
    expect(client.sessions.mock.calls[1]?.[0]).toEqual({ agentId: "claude", model: undefined });

    await rerender({ agentId: "claude", model: "sonnet", groupBy: "model" });
    await settle();
    expect(client.summary.mock.calls[2]?.[0]).toBe("model");
    expect(client.summary.mock.calls[2]?.[1]).toEqual({ agentId: "claude", model: "sonnet" });
    await unmount();
  });

  test("refetches right after the reporter saves something", async () => {
    const client = makeClient();
    const { reporter, emitSaved } = makeReporter();
    const { unmount } = renderHook(
      () => useObservabilityHistory({ groupBy: "agent", client, reporter }),
      {},
    );
    await settle();
    expect(client.sessions).toHaveBeenCalledTimes(1);

    emitSaved();
    await settle();
    expect(client.sessions).toHaveBeenCalledTimes(2);
    await unmount();
  });

  test("polls while the page is visible and stops while it is hidden", async () => {
    const client = makeClient();
    const { unmount } = renderHook(
      () =>
        useObservabilityHistory({
          groupBy: "agent",
          client,
          reporter: makeReporter().reporter,
          pollMs: 1000,
        }),
      {},
    );
    await settle();
    expect(client.sessions).toHaveBeenCalledTimes(1);

    await settle(3000);
    expect(client.sessions).toHaveBeenCalledTimes(4);

    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await settle(5000);
    expect(client.sessions).toHaveBeenCalledTimes(4);

    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(client.sessions).toHaveBeenCalledTimes(5);
    visibility.mockRestore();
    await unmount();
  });

  test("an answer to an old request never overwrites a newer one", async () => {
    const slow = deferred<SessionsResponse>();
    const client = makeClient();
    client.sessions.mockImplementationOnce(() => slow.promise);
    client.sessions.mockImplementation(async () => sessionsOf("current"));
    const reporter = makeReporter().reporter;

    const { result, rerender, unmount } = renderHook(
      (p: { agentId?: string }) =>
        useObservabilityHistory({ ...p, groupBy: "agent", client, reporter }),
      {},
    );
    await settle();
    await rerender({ agentId: "claude" });
    await settle();
    expect(result.current.sessions?.map((s) => s.sessionId)).toEqual(["current"]);

    // The first request finally answers, long after it was superseded
    slow.resolve(sessionsOf("stale"));
    await settle();
    expect(result.current.sessions?.map((s) => s.sessionId)).toEqual(["current"]);
    await unmount();
  });

  test("aborts the request it superseded", async () => {
    const signals: AbortSignal[] = [];
    const client = makeClient({
      sessions: vi.fn(async (_filters, signal?: AbortSignal) => {
        if (signal) signals.push(signal);
        return sessionsOf("s1");
      }),
    });
    const reporter = makeReporter().reporter;
    const { rerender, unmount } = renderHook(
      (p: { agentId?: string }) =>
        useObservabilityHistory({ ...p, groupBy: "agent", client, reporter }),
      {},
    );
    await settle();
    await rerender({ agentId: "claude" });
    await settle();

    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    await unmount();
    expect(signals[1]?.aborted).toBe(true);
  });

  test("ignores an answer that lands after unmount", async () => {
    const slow = deferred<SessionsResponse>();
    const client = makeClient({ sessions: vi.fn(() => slow.promise) });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = renderHook(
      () =>
        useObservabilityHistory({ groupBy: "agent", client, reporter: makeReporter().reporter }),
      {},
    );
    await unmount();
    slow.resolve(sessionsOf("late"));
    await settle();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  test("refresh() fetches again on demand", async () => {
    const client = makeClient();
    const { result, unmount } = renderHook(
      () =>
        useObservabilityHistory({ groupBy: "agent", client, reporter: makeReporter().reporter }),
      {},
    );
    await settle();
    act(() => result.current.refresh());
    await settle();
    expect(client.sessions).toHaveBeenCalledTimes(2);
    await unmount();
  });
});

describe("usePendingRows", () => {
  test("re-renders as rows arrive and are saved", async () => {
    const { reporter, setPending } = makeReporter();
    const { result, unmount } = renderHook(() => usePendingRows(reporter), {});
    expect(result.current).toEqual([]);

    const rows = [{ id: "a" } as ObservabilityEventRow];
    act(() => setPending(rows));
    expect(result.current).toBe(rows);

    act(() => setPending([]));
    expect(result.current).toEqual([]);
    await unmount();
  });
});

describe("useSessionHistory", () => {
  test("does nothing without a session", async () => {
    const client = makeClient();
    const { result, unmount } = renderHook(() => useSessionHistory(null, client), {});
    await settle();
    expect(result.current.status).toBe("idle");
    expect(result.current.history).toBeNull();
    expect(client.turns).not.toHaveBeenCalled();
    await unmount();
  });

  test("loads a session's turns and rollup", async () => {
    const client = makeClient({
      turns: vi.fn(async () => ({ turns: [turn("t1"), turn("t2")], nextCursor: null })),
    });
    const { result, unmount } = renderHook(
      (id: string) => useSessionHistory(id, client),
      "s1" as string,
    );
    expect(result.current.status).toBe("loading");
    await settle();

    expect(result.current.status).toBe("ok");
    expect(result.current.history?.turns.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(result.current.history?.rollup?.sessionId).toBe("s1");
    expect(result.current.hasOlder).toBe(false);
    expect(client.turns.mock.calls[0]?.[0]).toEqual({ sessionId: "s1", limit: 200 });
    expect(client.sessions.mock.calls[0]?.[0]).toEqual({ sessionId: "s1", limit: 1 });
    await unmount();
  });

  test("a session the database has no rollup for has history without one", async () => {
    const client = makeClient({ sessions: vi.fn(async () => sessionsOf()) });
    const { result, unmount } = renderHook(
      (id: string) => useSessionHistory(id, client),
      "s1" as string,
    );
    await settle();
    expect(result.current.history?.rollup).toBeNull();
    await unmount();
  });

  test("never shows one session's history against another", async () => {
    const slow = deferred<TurnsResponse>();
    const client = makeClient();
    client.turns.mockImplementation(async (filters: { sessionId: string }) =>
      filters.sessionId === "s1" ? { turns: [turn("mine", "s1")], nextCursor: null } : slow.promise,
    );
    const { result, rerender, unmount } = renderHook(
      (id: string) => useSessionHistory(id, client),
      "s1" as string,
    );
    await settle();
    expect(result.current.history?.turns[0]?.id).toBe("mine");

    await rerender("s2");
    // The moment the session changes, the old one's turns are gone, before s2 has answered
    expect(result.current.history).toBeNull();
    expect(result.current.status).toBe("loading");

    slow.resolve({ turns: [turn("theirs", "s2")], nextCursor: null });
    await settle();
    expect(result.current.history?.turns[0]?.id).toBe("theirs");
    await unmount();
  });

  test("an answer for a session that was left is discarded", async () => {
    const slow = deferred<TurnsResponse>();
    const client = makeClient();
    client.turns.mockImplementation(async (filters: { sessionId: string }) =>
      filters.sessionId === "s1"
        ? slow.promise
        : { turns: [turn("s2-turn", "s2")], nextCursor: null },
    );
    const { result, rerender, unmount } = renderHook(
      (id: string) => useSessionHistory(id, client),
      "s1" as string,
    );
    await rerender("s2");
    await settle();

    slow.resolve({ turns: [turn("s1-late", "s1")], nextCursor: null });
    await settle();
    expect(result.current.history?.turns.map((t) => t.id)).toEqual(["s2-turn"]);
    await unmount();
  });

  test("is offline, with no history, when the backend cannot be reached", async () => {
    const client = makeClient({ turns: vi.fn().mockRejectedValue(new TypeError("down")) });
    const { result, unmount } = renderHook(
      (id: string) => useSessionHistory(id, client),
      "s1" as string,
    );
    await settle();
    expect(result.current.status).toBe("offline");
    expect(result.current.history).toBeNull();
    await unmount();
  });

  test("loads older turns from the cursor and appends them", async () => {
    const client = makeClient();
    client.turns.mockImplementation(async (filters: { before?: string }) =>
      filters.before === "cursor-1"
        ? { turns: [turn("old")], nextCursor: null }
        : { turns: [turn("new")], nextCursor: "cursor-1" },
    );
    const { result, unmount } = renderHook(
      (id: string) => useSessionHistory(id, client),
      "s1" as string,
    );
    await settle();
    expect(result.current.hasOlder).toBe(true);

    act(() => result.current.loadOlder());
    await settle();
    expect(result.current.history?.turns.map((t) => t.id)).toEqual(["new", "old"]);
    expect(result.current.hasOlder).toBe(false);
    expect(client.turns.mock.calls[1]?.[0]).toEqual({
      sessionId: "s1",
      limit: 200,
      before: "cursor-1",
    });
    await unmount();
  });

  test("refresh() fetches again", async () => {
    const client = makeClient();
    const { result, unmount } = renderHook(
      (id: string) => useSessionHistory(id, client),
      "s1" as string,
    );
    await settle();
    act(() => result.current.refresh());
    await settle();
    expect(client.turns).toHaveBeenCalledTimes(2);
    await unmount();
  });
});
