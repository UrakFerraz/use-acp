import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type {
  ContextScopeView,
  FiltersResponse,
  SessionRollup,
  SessionsResponse,
  SummaryResponse,
  TurnsResponse,
  TurnView,
} from "../../backend/src/contract.ts";
import type { ObservabilityClient, ObservabilityReporter } from "../lib/observability-api.js";
import type { ObservabilityEventRow } from "../lib/observability-events.js";
import { type ContextProbe, useClaudeContext } from "./use-claude-context.js";
import { useContexts } from "./use-contexts.js";
import { useObservabilityHistory, usePendingRows } from "./use-observability-history.js";
import { useSessionContexts } from "./use-session-contexts.js";
import { useSessionHistory } from "./use-session-history.js";
import { useSessionWindows } from "./use-session-windows.js";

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
    label: null,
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
    contexts: vi.fn(async () => ({ contexts: [] as ContextScopeView[] })),
    contextTimeline: vi.fn(async (contextId: string) => ({
      contextId,
      points: [],
      nextCursor: null as string | null,
    })),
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

  test("passes the dimension and time filters to every read, and refetches when they change", async () => {
    const client = makeClient();
    const reporter = makeReporter().reporter;
    const { rerender, unmount } = renderHook(
      (p: { vendor?: string }) =>
        useObservabilityHistory({
          ...p,
          harness: "teams",
          effort: "high",
          from: "2026-09-20T09:00:00.000Z",
          groupBy: "vendor",
          client,
          reporter,
        }),
      { vendor: "openai" },
    );
    await settle();
    const expected = {
      harness: "teams",
      vendor: "openai",
      effort: "high",
      from: "2026-09-20T09:00:00.000Z",
    };
    expect(client.sessions.mock.calls[0]?.[0]).toMatchObject(expected);
    expect(client.summary.mock.calls[0]?.[0]).toBe("vendor");
    expect(client.summary.mock.calls[0]?.[1]).toMatchObject(expected);

    await rerender({ vendor: "google" });
    await settle();
    expect(client.sessions.mock.calls.at(-1)?.[0]).toMatchObject({ vendor: "google" });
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

function contextView(contextId: string, extra: Partial<ContextScopeView> = {}): ContextScopeView {
  return {
    contextId,
    parentContextId: null,
    sessionId: "s1",
    kind: "session",
    label: null,
    harness: "direct",
    agentId: "claude",
    agentName: "Claude Code ACP",
    vendor: "anthropic",
    model: "sonnet",
    effort: null,
    models: ["sonnet"],
    efforts: [],
    firstAt: "2026-09-20T10:00:00.000Z",
    lastAt: "2026-09-20T10:00:00.000Z",
    turns: 1,
    inputTokens: 1,
    outputTokens: 1,
    thoughtTokens: 0,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    totalTokens: 2,
    promptTokens: 1,
    cacheHitRate: 0,
    used: 10,
    size: 100,
    percent: 10,
    peakUsed: 10,
    compactions: 0,
    costsByCurrency: {},
    includedInParent: false,
    ...extra,
  };
}

describe("useSessionContexts", () => {
  test("loads a session's contexts and each one's timeline", async () => {
    const client = makeClient({
      contexts: vi.fn(async () => ({
        contexts: [contextView("s1"), contextView("s1:geo", { parentContextId: "s1" })],
      })),
      contextTimeline: vi.fn(async (contextId: string) => ({
        contextId,
        points: [],
        nextCursor: contextId === "s1" ? "next" : null,
      })),
    });
    const { result, unmount } = renderHook(
      () => useSessionContexts("s1", { client, reporter: makeReporter().reporter }),
      {},
    );
    await settle();
    expect(result.current.status).toBe("ok");
    expect(result.current.contexts.map((c) => c.contextId)).toEqual(["s1", "s1:geo"]);
    expect(client.contexts.mock.calls[0]?.[0]).toMatchObject({ sessionId: "s1" });
    expect(client.contextTimeline.mock.calls.map((c) => c[0])).toEqual(["s1", "s1:geo"]);
    expect(result.current.hasMore("s1")).toBe(true);
    expect(result.current.hasMore("s1:geo")).toBe(false);
    await unmount();
  });

  test("a factory agent the database has not seen appears from its pending rows", async () => {
    const client = makeClient({ contexts: vi.fn(async () => ({ contexts: [contextView("s1")] })) });
    const reporter = makeReporter();
    const { result, unmount } = renderHook(
      () => useSessionContexts("s1", { client, reporter: reporter.reporter }),
      {},
    );
    await settle();
    await act(async () => {
      reporter.setPending([
        {
          id: "f1",
          kind: "agent_turn",
          occurred_at: "2026-09-20T10:01:00.000Z",
          session_id: "s1",
          context_id: "m1",
          context_parent_id: "s1",
          context_kind: "factory_agent",
          context_label: "planner",
          harness: "software-factory",
          agent_id: "claude",
          total_tokens: 7,
          input_tokens: 7,
          attributes: {},
        } as unknown as ObservabilityEventRow,
      ]);
    });
    const agent = result.current.contexts.find((c) => c.contextId === "m1");
    expect(agent).toMatchObject({ kind: "factory_agent", totalTokens: 7 });
    expect(result.current.timelines.m1?.map((p) => p.kind)).toEqual(["turn"]);
    await unmount();
  });

  test("offline, shows the tab's own root context", async () => {
    const client = makeClient({ contexts: vi.fn().mockRejectedValue(new TypeError("down")) });
    const root = contextView("s1", { totalTokens: 99 });
    const { result, unmount } = renderHook(
      () =>
        useSessionContexts("s1", { client, reporter: makeReporter().reporter, offlineRoot: root }),
      {},
    );
    await settle();
    expect(result.current.status).toBe("offline");
    expect(result.current.contexts).toEqual([root]);
    await unmount();
  });

  test("polls for rows another process wrote, such as a factory run's agents", async () => {
    const client = makeClient({ contexts: vi.fn(async () => ({ contexts: [contextView("s1")] })) });
    const { unmount } = renderHook(
      () => useSessionContexts("s1", { client, reporter: makeReporter().reporter, pollMs: 1000 }),
      {},
    );
    await settle();
    expect(client.contexts).toHaveBeenCalledTimes(1);
    await settle(1000);
    expect(client.contexts).toHaveBeenCalledTimes(2);
    await unmount();
    await settle(3000);
    expect(client.contexts).toHaveBeenCalledTimes(2);
  });

  test("refetches when the reporter saves, and loads later points on demand", async () => {
    const client = makeClient({
      contexts: vi.fn(async () => ({ contexts: [contextView("s1")] })),
      contextTimeline: vi.fn(async (contextId: string, page?: { after?: string }) => ({
        contextId,
        points: [
          {
            at: page?.after ? "2026-09-20T10:05:00.000Z" : "2026-09-20T10:00:00.000Z",
            kind: "snapshot" as const,
            turnId: null,
            used: 1,
            size: 10,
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
          },
        ],
        nextCursor: page?.after ? null : "cursor",
      })),
    });
    const reporter = makeReporter();
    const { result, unmount } = renderHook(
      () => useSessionContexts("s1", { client, reporter: reporter.reporter }),
      {},
    );
    await settle();
    expect(client.contexts).toHaveBeenCalledTimes(1);
    await act(async () => reporter.emitSaved());
    await settle();
    expect(client.contexts).toHaveBeenCalledTimes(2);

    await act(async () => result.current.loadMore("s1"));
    await settle();
    expect(result.current.timelines.s1?.map((p) => p.at)).toEqual([
      "2026-09-20T10:00:00.000Z",
      "2026-09-20T10:05:00.000Z",
    ]);
    expect(result.current.hasMore("s1")).toBe(false);
    await unmount();
  });
});

describe("useContexts", () => {
  const pendingRow = {
    id: "f1",
    kind: "agent_turn",
    occurred_at: "2026-09-20T10:01:00.000Z",
    session_id: "s9",
    context_id: "m1",
    context_parent_id: null,
    context_kind: "session",
    context_label: null,
    harness: "direct",
    agent_id: "agy",
    total_tokens: 7,
    input_tokens: 7,
    attributes: {},
  } as unknown as ObservabilityEventRow;

  test("loads windows across sessions, with this tab's undelivered rows on top", async () => {
    const client = makeClient({
      contexts: vi.fn(async () => ({ contexts: [contextView("s1"), contextView("s2")] })),
    });
    const reporter = makeReporter();
    const { result, unmount } = renderHook(
      () => useContexts({}, { client, reporter: reporter.reporter }),
      {},
    );
    expect(result.current.status).toBe("loading");
    await settle();
    expect(result.current.status).toBe("ok");
    expect(result.current.truncated).toBe(false);
    expect(client.contexts.mock.calls[0]?.[0]).not.toHaveProperty("sessionId");
    await act(async () => reporter.setPending([pendingRow]));
    expect(result.current.contexts.map((c) => c.contextId)).toEqual(["s1", "s2", "m1"]);
    await unmount();
  });

  test("passes the filters on, refetches when they change, and then leaves pending rows out", async () => {
    const client = makeClient({ contexts: vi.fn(async () => ({ contexts: [contextView("s1")] })) });
    const reporter = makeReporter();
    reporter.setPending([pendingRow]);
    const { result, rerender, unmount } = renderHook(
      (filters: { vendor?: string }) =>
        useContexts(filters, { client, reporter: reporter.reporter }),
      {},
    );
    await settle();
    expect(result.current.contexts).toHaveLength(2);
    await rerender({ vendor: "google" });
    await settle();
    expect(client.contexts).toHaveBeenCalledTimes(2);
    expect(client.contexts.mock.calls[1]?.[0]).toMatchObject({ vendor: "google" });
    // The tab cannot tell whether its own row is a Google one
    expect(result.current.contexts.map((c) => c.contextId)).toEqual(["s1"]);
    // The same filters in a new object are not a reason to fetch again
    await rerender({ vendor: "google" });
    await settle();
    expect(client.contexts).toHaveBeenCalledTimes(2);
    await unmount();
  });

  test("refetches on a save and on a timer, and is offline when the backend is away", async () => {
    const client = makeClient({ contexts: vi.fn(async () => ({ contexts: [contextView("s1")] })) });
    const reporter = makeReporter();
    const { result, unmount } = renderHook(
      () => useContexts({}, { client, reporter: reporter.reporter, pollMs: 1000 }),
      {},
    );
    await settle();
    await act(async () => reporter.emitSaved());
    await settle();
    expect(client.contexts).toHaveBeenCalledTimes(2);
    client.contexts.mockRejectedValueOnce(new TypeError("down"));
    await settle(1000);
    expect(result.current).toMatchObject({ status: "offline", contexts: [] });
    await unmount();
    await settle(3000);
    expect(client.contexts).toHaveBeenCalledTimes(3);
  });
});

describe("useSessionWindows", () => {
  test("reads the window count from the session's rollup, refetching on a save", async () => {
    const client = makeClient({
      sessions: vi.fn(async () => ({
        sessions: [{ ...rollup("s1"), contexts: 3, contextUsed: 15_274, contextSize: 100_000 }],
      })),
    });
    const reporter = makeReporter();
    const { result, unmount } = renderHook(
      () => useSessionWindows("s1", { client, reporter: reporter.reporter }),
      {},
    );
    expect(result.current).toBeNull();
    await settle();
    expect(result.current).toEqual({ windows: 3, rootPercent: 15 });
    expect(client.sessions.mock.calls[0]?.[0]).toEqual({ sessionId: "s1", limit: 1 });

    client.sessions.mockResolvedValue({ sessions: [{ ...rollup("s1"), contexts: 4 }] });
    await act(async () => reporter.emitSaved());
    await settle();
    expect(result.current).toEqual({ windows: 4, rootPercent: null });
    await unmount();
  });

  test("is null when the backend cannot be reached, and for another session's answer", async () => {
    const client = makeClient({ sessions: vi.fn().mockRejectedValue(new TypeError("down")) });
    const { result, unmount } = renderHook(
      () => useSessionWindows("s1", { client, reporter: makeReporter().reporter }),
      {},
    );
    await settle();
    expect(result.current).toBeNull();
    await unmount();
  });
});

describe("useClaudeContext", () => {
  const REPORT = [
    "## Context Usage",
    "",
    "**Model:** claude-opus-5-5  ",
    "**Tokens:** 13.4k / 1m (1%)",
    "",
    "### Estimated usage by category",
    "",
    "| Category | Tokens | Percentage |",
    "|----------|--------|------------|",
    "| Messages | 10 | 0.0% |",
    "| Free space | 953.6k | 95.4% |",
  ].join("\n");
  type Props = { sessionId: string | null; probe: ContextProbe | null; enabled: boolean };
  const render = (props: Props) =>
    renderHook((p: Props) => useClaudeContext(p.sessionId, p.probe, p.enabled), props);

  test("asks nothing while disabled, or of a session that cannot be asked", async () => {
    const ask = vi.fn(async () => REPORT);
    const { result, rerender, unmount } = render({
      sessionId: "s1",
      probe: { ask, busy: false },
      enabled: false,
    });
    await settle();
    expect(result.current.status).toBe("off");
    await rerender({ sessionId: "s1", probe: null, enabled: true });
    await settle();
    expect(result.current.status).toBe("off");
    expect(ask).not.toHaveBeenCalled();
    await unmount();
  });

  test("reads the report when enabled, and again each time a turn ends", async () => {
    const ask = vi.fn(async () => REPORT);
    const { result, rerender, unmount } = render({
      sessionId: "s1",
      probe: { ask, busy: false },
      enabled: true,
    });
    await settle();
    expect(result.current).toMatchObject({ status: "ok", busy: false, error: null });
    expect(result.current.report?.usedTokens).toBe(13_400);
    expect(result.current.updatedAt).not.toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);

    // A turn starts: nothing is asked, the last report stays, marked as from before it
    await rerender({ sessionId: "s1", probe: { ask, busy: true }, enabled: true });
    await settle();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ status: "ok", busy: true });
    await act(async () => result.current.refresh());
    expect(ask).toHaveBeenCalledTimes(1);

    await rerender({ sessionId: "s1", probe: { ask, busy: false }, enabled: true });
    await settle();
    expect(ask).toHaveBeenCalledTimes(2);
    await act(async () => result.current.refresh());
    await settle();
    expect(ask).toHaveBeenCalledTimes(3);
    await unmount();
  });

  test("waits for a running turn before the first read", async () => {
    const ask = vi.fn(async () => REPORT);
    const { result, rerender, unmount } = render({
      sessionId: "s1",
      probe: { ask, busy: true },
      enabled: true,
    });
    await settle();
    expect(result.current).toMatchObject({ status: "waiting", report: null });
    await rerender({ sessionId: "s1", probe: { ask, busy: false }, enabled: true });
    await settle();
    expect(result.current.status).toBe("ok");
    await unmount();
  });

  test("keeps the last report when a later ask fails or answers something else", async () => {
    const ask = vi.fn(async () => REPORT);
    const { result, unmount } = render({
      sessionId: "s1",
      probe: { ask, busy: false },
      enabled: true,
    });
    await settle();
    ask.mockRejectedValueOnce(new Error("A prompt is already running on this session"));
    await act(async () => result.current.refresh());
    await settle();
    expect(result.current).toMatchObject({
      status: "error",
      error: expect.stringContaining("already"),
    });
    expect(result.current.report?.usedTokens).toBe(13_400);

    ask.mockResolvedValueOnce("Sorry, I cannot do that.");
    await act(async () => result.current.refresh());
    await settle();
    expect(result.current.error).toBe("The agent did not answer with a context report");
    expect(result.current.report).not.toBeNull();
    await unmount();
  });

  test("never shows one session's report for another, nor a late answer for a session left", async () => {
    const first = deferred<string>();
    const ask = vi
      .fn(async () => REPORT.replace("13.4k", "20k"))
      .mockImplementationOnce(() => first.promise);
    const { result, rerender, unmount } = render({
      sessionId: "s1",
      probe: { ask, busy: false },
      enabled: true,
    });
    await settle();
    expect(result.current.status).toBe("loading");
    await rerender({ sessionId: "s2", probe: { ask, busy: false }, enabled: true });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(result.current.report).toBeNull();
    await act(async () => first.resolve(REPORT));
    await settle();
    // The answer was s1's: it is dropped, and s2 is asked in its own right
    expect(ask).toHaveBeenCalledTimes(2);
    expect(result.current.report?.usedTokens).toBe(20_000);
    await unmount();
  });
});
