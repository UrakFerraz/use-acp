import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  createObservabilityClient,
  createObservabilityReporter,
  ObservabilityApiError,
} from "./observability-api.js";
import type { ObservabilityEventRow } from "./observability-events.js";

function row(id: string): ObservabilityEventRow {
  return { id, kind: "turn", agent_id: "claude", session_id: "s" } as ObservabilityEventRow;
}

function ok() {
  return new Response(JSON.stringify({ received: 1, inserted: 1 }), { status: 200 });
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function bodyIds(fetchMock: { mock: { calls: unknown[][] } }, call: number): string[] {
  const init = fetchMock.mock.calls[call]?.[1] as RequestInit;
  return (JSON.parse(init.body as string).events as ObservabilityEventRow[]).map((e) => e.id);
}

describe("createObservabilityReporter", () => {
  test("batches rows pushed within the window into one request", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => ok());
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock, flushMs: 2000 });

    reporter.push([row("a")]);
    reporter.push([row("b"), row("c")]);
    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodyIds(fetchMock, 0)).toEqual(["a", "b", "c"]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/observability/events");
    reporter.dispose();
  });

  test("splits a large queue into batches of maxBatch", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => ok());
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock, maxBatch: 2 });
    reporter.push(["a", "b", "c", "d", "e"].map(row));
    await reporter.flush();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(bodyIds(fetchMock, 2)).toEqual(["e"]);
    expect(reporter.pending()).toEqual([]);
    reporter.dispose();
  });

  test("keeps rows while the backend is unreachable, and retries with a growing delay", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"));
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock, flushMs: 100 });
    reporter.push([row("a")]);

    await vi.advanceTimersByTimeAsync(100);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(reporter.pending().map((r) => r.id)).toEqual(["a"]);

    // First retry after 1s, the next after 2s
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    reporter.dispose();
  });

  test("delivers the queued rows once the backend comes back, and tells subscribers", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("down"))
      .mockImplementation(async () => ok());
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock, flushMs: 100 });
    const saved = vi.fn();
    reporter.subscribe(saved);

    reporter.push([row("a")]);
    await vi.advanceTimersByTimeAsync(100);
    expect(saved).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(reporter.pending()).toEqual([]);
    reporter.dispose();
  });

  test("a 5xx keeps the rows and retries", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("oops", { status: 503 }))
      .mockImplementation(async () => ok());
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock, flushMs: 100 });
    reporter.push([row("a")]);

    await vi.advanceTimersByTimeAsync(100);
    expect(reporter.pending()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(reporter.pending()).toEqual([]);
    reporter.dispose();
  });

  test("a 4xx drops the rejected rows, so they cannot block the ones behind them", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("bad row", { status: 400 }))
      .mockImplementation(async () => ok());
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock, maxBatch: 1 });
    const saved = vi.fn();
    reporter.subscribe(saved);
    reporter.push([row("poison"), row("good")]);
    await reporter.flush();

    expect(bodyIds(fetchMock, 0)).toEqual(["poison"]);
    expect(bodyIds(fetchMock, 1)).toEqual(["good"]);
    expect(reporter.pending()).toEqual([]);
    expect(error).toHaveBeenCalled();
    // Only the accepted request counts as a save
    expect(saved).toHaveBeenCalledTimes(1);
    reporter.dispose();
  });

  // The backend takes a batch whole or not at all: it answers 400 to any request holding "poison"
  const refusingPoison = () =>
    vi.fn<typeof fetch>(async (_url, init) => {
      const ids = (
        JSON.parse((init as RequestInit).body as string).events as ObservabilityEventRow[]
      ).map((event) => event.id);
      return ids.includes("poison") ? new Response("bad row", { status: 400 }) : ok();
    });

  test("one row the backend refuses does not cost the rows sent beside it", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = refusingPoison();
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock });
    const saved = vi.fn();
    reporter.subscribe(saved);
    reporter.push([row("a"), row("poison"), row("b")]);
    await reporter.flush();

    // The batch, refused whole; then each row by itself
    expect(fetchMock.mock.calls.map((_, call) => bodyIds(fetchMock, call))).toEqual([
      ["a", "poison", "b"],
      ["a"],
      ["poison"],
      ["b"],
    ]);
    expect(reporter.pending()).toEqual([]);
    expect(saved).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("poison");
    reporter.dispose();
  });

  test("rows not yet resent stay queued when the backend goes away halfway through", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("bad row", { status: 400 }))
      .mockResolvedValueOnce(ok())
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockImplementation(async () => ok());
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock });
    reporter.push([row("a"), row("b"), row("c")]);
    await reporter.flush();
    expect(reporter.pending().map((r) => r.id)).toEqual(["b", "c"]);

    // The retry sends what is left as a batch again
    await vi.advanceTimersByTimeAsync(1000);
    expect(bodyIds(fetchMock, 3)).toEqual(["b", "c"]);
    expect(reporter.pending()).toEqual([]);
    reporter.dispose();
  });

  test("caps the queue, dropping the oldest rows", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const reporter = createObservabilityReporter({
      fetchImpl: vi.fn<typeof fetch>(async () => ok()),
      maxQueue: 3,
    });
    reporter.push(["a", "b", "c", "d", "e"].map(row));

    expect(reporter.pending().map((r) => r.id)).toEqual(["c", "d", "e"]);
    expect(warn).toHaveBeenCalled();
    reporter.dispose();
  });

  test("rows pushed while a request is in flight are sent too", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn<typeof fetch>(async () => {
      await gate;
      return ok();
    });
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock });
    reporter.push([row("a")]);
    const flushing = reporter.flush();
    reporter.push([row("b")]);
    release();
    await flushing;

    expect(reporter.pending()).toEqual([]);
    expect([...bodyIds(fetchMock, 0), ...bodyIds(fetchMock, 1)]).toEqual(["a", "b"]);
    reporter.dispose();
  });

  test("leaving the page sends what is queued with keepalive, and keeps it queued", () => {
    const fetchMock = vi.fn<typeof fetch>(async () => ok());
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock });
    reporter.push([row("a"), row("b")]);

    window.dispatchEvent(new Event("pagehide"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).keepalive).toBe(true);
    expect(reporter.pending()).toHaveLength(2);
    reporter.dispose();
  });

  test("a disposed reporter sends nothing more", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => ok());
    const reporter = createObservabilityReporter({ fetchImpl: fetchMock });
    reporter.push([row("a")]);
    reporter.dispose();
    await vi.advanceTimersByTimeAsync(10_000);
    window.dispatchEvent(new Event("pagehide"));

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("reporter pending snapshot", () => {
  test("pending() is the same array until the queue changes", () => {
    const reporter = createObservabilityReporter({
      fetchImpl: vi.fn<typeof fetch>(async () => ok()),
    });
    const empty = reporter.pending();
    expect(reporter.pending()).toBe(empty);

    reporter.push([row("a")]);
    const one = reporter.pending();
    expect(one).not.toBe(empty);
    expect(reporter.pending()).toBe(one);
    reporter.dispose();
  });

  test("subscribePending fires when rows arrive, and again when they are saved", async () => {
    const reporter = createObservabilityReporter({
      fetchImpl: vi.fn<typeof fetch>(async () => ok()),
    });
    const changed = vi.fn();
    const unsubscribe = reporter.subscribePending(changed);

    reporter.push([row("a")]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(reporter.pending()).toHaveLength(1);

    await reporter.flush();
    expect(changed).toHaveBeenCalledTimes(2);
    expect(reporter.pending()).toEqual([]);

    unsubscribe();
    reporter.push([row("b")]);
    expect(changed).toHaveBeenCalledTimes(2);
    reporter.dispose();
  });

  test("a failed send leaves pending untouched and silent", async () => {
    const reporter = createObservabilityReporter({
      fetchImpl: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("down")),
    });
    reporter.push([row("a")]);
    const changed = vi.fn();
    reporter.subscribePending(changed);
    await reporter.flush();

    expect(changed).not.toHaveBeenCalled();
    expect(reporter.pending().map((r) => r.id)).toEqual(["a"]);
    reporter.dispose();
  });
});

describe("createObservabilityClient", () => {
  function json(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status });
  }

  test("sends filters as a query string and leaves empty ones out", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({ groupBy: "model", groups: [] }));
    const client = createObservabilityClient({ fetchImpl: fetchMock });
    await client.summary("model", {
      agentId: "claude",
      model: "",
      from: undefined,
      sessionId: "s 1",
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/observability/summary?agentId=claude&sessionId=s+1&groupBy=model",
    );
  });

  test("passes the abort signal through", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({ sessions: [] }));
    const controller = new AbortController();
    await createObservabilityClient({ fetchImpl: fetchMock }).sessions({}, controller.signal);
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).signal).toBe(controller.signal);
  });

  test("reads sessions, turns and filters from their endpoints", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({}));
    const client = createObservabilityClient({ fetchImpl: fetchMock });
    await client.sessions({ agentId: "claude" });
    await client.turns({ sessionId: "s1", limit: 50, before: "abc" });
    await client.filters();

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "/api/observability/sessions?agentId=claude",
      "/api/observability/turns?sessionId=s1&limit=50&before=abc",
      "/api/observability/filters",
    ]);
  });

  test("reads a session's contexts, and a context's timeline by its escaped id", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({}));
    const client = createObservabilityClient({ fetchImpl: fetchMock });
    await client.contexts({ sessionId: "s1", harness: "teams", vendor: "", limit: 20 });
    await client.contextTimeline("s1:geo/1", { limit: 100, after: "cur" });
    await client.contextTimeline("s1");

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "/api/observability/contexts?sessionId=s1&harness=teams&limit=20",
      "/api/observability/contexts/s1%3Ageo%2F1/timeline?limit=100&after=cur",
      "/api/observability/contexts/s1/timeline",
    ]);
  });

  test("a non-2xx response rejects with its status", async () => {
    const client = createObservabilityClient({
      fetchImpl: vi.fn<typeof fetch>(async () => json({ error: "internal_error" }, 500)),
    });
    await expect(client.filters()).rejects.toMatchObject({
      name: "ObservabilityApiError",
      status: 500,
    });
    await expect(client.filters()).rejects.toBeInstanceOf(ObservabilityApiError);
  });

  test("a network failure rejects with the fetch's own error", async () => {
    const client = createObservabilityClient({
      fetchImpl: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch")),
    });
    await expect(client.sessions()).rejects.toThrow("Failed to fetch");
  });
});
