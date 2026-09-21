import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createObservabilityReporter } from "./observability-api.js";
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
