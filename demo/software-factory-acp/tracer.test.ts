import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTracer } from "./tracer.ts";

let dir: string;
let eventsLogPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "factory-tracer-"));
  eventsLogPath = join(dir, "events.jsonl");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function okResponse(): Response {
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
}

describe("createTracer", () => {
  it("batches queued rows into a single POST matching FactoryIngestBody", async () => {
    const calls: unknown[] = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push(JSON.parse((init?.body as string) ?? "{}"));
      return okResponse();
    });
    const tracer = createTracer({ adwId: "abc123", eventsLogPath, intervalMs: 0, fetchImpl });

    tracer.run({ adw: "scout", status: "running", started_at: new Date().toISOString() });
    tracer.phase({
      id: "abc123_00_scout",
      seq: 0,
      name: "scout",
      kind: "scout",
      status: "running",
    });
    tracer.event({ type: "run_start", payload: {} });

    await tracer.flush();

    expect(calls).toHaveLength(1);
    const body = calls[0] as Record<string, unknown[] | undefined>;
    expect(body.runs).toHaveLength(1);
    expect(body.phases).toHaveLength(1);
    expect(body.events).toHaveLength(1);
    expect(body.runs?.[0]).toMatchObject({ adw_id: "abc123", adw: "scout", rev: 1 });
  });

  it("assigns monotonically increasing rev per call and evt_/env_ ids", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      okResponse(),
    );
    const tracer = createTracer({ adwId: "abc", eventsLogPath, intervalMs: 0, fetchImpl });

    tracer.run({ adw: "scout", status: "running", started_at: "2024-01-01T00:00:00.000Z" });
    tracer.run({ adw: "scout", status: "success", started_at: "2024-01-01T00:00:00.000Z" });
    tracer.event({ type: "log", payload: {} });
    tracer.envelope({
      phase_id: "p1",
      role: "scout",
      valid: true,
      data: {},
    });

    await tracer.flush();
    const body = JSON.parse((fetchImpl.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.runs.map((r: { rev: number }) => r.rev)).toEqual([1, 2]);
    expect(body.events[0].id).toMatch(/^evt_[0-9a-f]{12}$/);
    expect(body.envelopes[0].id).toMatch(/^env_[0-9a-f]{12}$/);
  });

  it("retries with backoff on a network rejection, keeping rows queued in order", async () => {
    let attempt = 0;
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
      attempt++;
      if (attempt === 1) throw new Error("ECONNREFUSED");
      return okResponse();
    });
    const tracer = createTracer({
      adwId: "abc",
      eventsLogPath,
      intervalMs: 0,
      fetchImpl,
      backoffStartMs: 5,
      backoffMaxMs: 20,
    });

    tracer.event({ type: "log", payload: { n: 1 } });
    await tracer.flush(); // fails, requeues, sleeps briefly
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    tracer.event({ type: "log", payload: { n: 2 } }); // queued alongside the retry
    await tracer.flush(); // succeeds this time
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    const body = JSON.parse((fetchImpl.mock.calls[1]?.[1] as RequestInit).body as string);
    // The row that failed to send stays ahead of the one queued afterward
    expect(body.events.map((e: { payload: { n: number } }) => e.payload.n)).toEqual([1, 2]);
  });

  it("retries with backoff on a 5xx response", async () => {
    let attempt = 0;
    const fetchImpl = vi.fn(async () => {
      attempt++;
      return attempt === 1 ? new Response("boom", { status: 503 }) : okResponse();
    });
    const tracer = createTracer({
      adwId: "abc",
      eventsLogPath,
      intervalMs: 0,
      fetchImpl,
      backoffStartMs: 5,
    });
    tracer.event({ type: "log", payload: {} });
    await tracer.flush();
    await tracer.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("drops rows on a 4xx response instead of retrying", async () => {
    const fetchImpl = vi.fn(async () => new Response("bad", { status: 422 }));
    const tracer = createTracer({ adwId: "abc", eventsLogPath, intervalMs: 0, fetchImpl });
    tracer.event({ type: "log", payload: {} });
    await tracer.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Nothing left queued to retry: a second flush sends nothing (no further fetch call)
    await tracer.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("drops the oldest row once a queue exceeds maxQueue", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      okResponse(),
    );
    const tracer = createTracer({
      adwId: "abc",
      eventsLogPath,
      intervalMs: 0,
      fetchImpl,
      maxQueue: 2,
    });
    tracer.event({ type: "log", message: "1", payload: {} });
    tracer.event({ type: "log", message: "2", payload: {} });
    tracer.event({ type: "log", message: "3", payload: {} });
    await tracer.flush();
    const body = JSON.parse((fetchImpl.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.events.map((e: { message: string }) => e.message)).toEqual(["2", "3"]);
  });

  it("never throws into the caller even when fetch always rejects", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    });
    const tracer = createTracer({
      adwId: "abc",
      eventsLogPath,
      intervalMs: 0,
      fetchImpl,
      backoffStartMs: 1,
    });
    tracer.event({ type: "log", payload: {} });
    await expect(tracer.flush()).resolves.toBeUndefined();
    await expect(tracer.close(50)).resolves.toBeUndefined();
  });

  it("mirrors every event to events.jsonl regardless of the backend's health", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("down");
    });
    const tracer = createTracer({
      adwId: "abc",
      eventsLogPath,
      intervalMs: 0,
      fetchImpl,
      backoffStartMs: 1,
    });
    tracer.event({ type: "log", message: "first", payload: {} });
    tracer.event({ type: "log", message: "second", payload: {} });

    const lines = readFileSync(eventsLogPath, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] ?? "").message).toBe("first");
    expect(JSON.parse(lines[1] ?? "").message).toBe("second");
  });

  it("close() flushes within its timeout even if the backend never recovers", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("down");
    });
    const tracer = createTracer({
      adwId: "abc",
      eventsLogPath,
      intervalMs: 0,
      fetchImpl,
      backoffStartMs: 5,
    });
    tracer.event({ type: "log", payload: {} });
    const started = Date.now();
    await tracer.close(60);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("close() flushes queued rows once the backend is healthy", async () => {
    const fetchImpl = vi.fn(async () => okResponse());
    const tracer = createTracer({ adwId: "abc", eventsLogPath, intervalMs: 0, fetchImpl });
    tracer.run({ adw: "scout", status: "success", started_at: "2024-01-01T00:00:00.000Z" });
    await tracer.close(1000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
