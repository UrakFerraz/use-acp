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

function recordingFetch(responses: Array<() => Response | Promise<Response>> = []) {
  const bodies: Array<Record<string, Array<Record<string, unknown>> | undefined>> = [];
  const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse((init?.body as string) ?? "{}"));
    const next = responses.shift();
    return next ? next() : okResponse();
  });
  return { bodies, fetchImpl };
}

const quiet = { intervalMs: 0, backoffStartMs: 1, backoffMaxMs: 2 };
const ISO = "2026-09-20T10:00:00.000Z";

describe("createTracer", () => {
  it("batches every kind of row into one POST matching FactoryIngestBody", async () => {
    const { bodies, fetchImpl } = recordingFetch();
    const tracer = createTracer({ adwId: "abc123", eventsLogPath, fetchImpl, ...quiet });

    tracer.run({ adw_name: "adw_scout", status: "running", started_at: ISO });
    tracer.phase({ phase_id: "abc123_01_request", seq: 1, name: "request", kind: "engineer" });
    tracer.agentSession({ agent: "scout", coding_agent: "claude" });
    tracer.prompt({
      phase_id: "abc123_02_scout",
      agent: "scout",
      system_prompt: "s",
      user_prompt: "u",
    });
    tracer.event({ type: "phase_start", phase_id: "abc123_01_request" });
    tracer.envelope({ phase_id: "p", agent: "scout", output_type: "ScoutOutput", valid: true });
    tracer.gate({ phase_id: "p", gate: "artifacts_exist", attempt: 1, passed: true });

    await tracer.flush();

    expect(bodies).toHaveLength(1);
    const body = bodies[0] ?? {};
    expect(body.runs?.[0]).toMatchObject({ adw_id: "abc123", adw_name: "adw_scout" });
    expect(body.phases?.[0]).toMatchObject({ phase_id: "abc123_01_request", adw_id: "abc123" });
    expect(body.agents?.[0]).toMatchObject({ agent: "scout", adw_id: "abc123" });
    expect(body.prompts?.[0]).toMatchObject({ id: "abc123_02_scout:scout" });
    expect(body.events?.[0]?.event_id).toMatch(/^evt_/);
    expect(body.envelopes?.[0]?.envelope_id).toMatch(/^env_/);
    expect(body.gates?.[0]?.id).toBe("p:artifacts_exist:1");
  });

  it("coalesces a key's updates into its full latest state, with a newer rev", async () => {
    const { bodies, fetchImpl } = recordingFetch();
    const tracer = createTracer({ adwId: "a", eventsLogPath, fetchImpl, ...quiet });

    tracer.phase({
      phase_id: "a_01_plan",
      seq: 1,
      name: "plan",
      status: "running",
      started_at: ISO,
    });
    tracer.phase({ phase_id: "a_01_plan", attempt: 1 });
    await tracer.flush();
    // a later end-of-phase update that only says what changed still ships the start time
    tracer.phase({ phase_id: "a_01_plan", status: "success", ended_at: ISO, error: undefined });
    await tracer.flush();

    expect(bodies[0]?.phases).toEqual([
      expect.objectContaining({ status: "running", attempt: 1, rev: 2 }),
    ]);
    expect(bodies[1]?.phases).toEqual([
      expect.objectContaining({
        status: "success",
        started_at: ISO,
        name: "plan",
        attempt: 1,
        rev: 3,
      }),
    ]);
  });

  it("sends nothing when nothing changed since the last flush", async () => {
    const { fetchImpl } = recordingFetch();
    const tracer = createTracer({ adwId: "a", eventsLogPath, fetchImpl, ...quiet });
    tracer.run({ status: "running" });
    await tracer.flush();
    await tracer.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("stamps an event's started_at unless it carries its own span", async () => {
    const { bodies, fetchImpl } = recordingFetch();
    const tracer = createTracer({
      adwId: "a",
      eventsLogPath,
      fetchImpl,
      now: () => new Date(ISO),
      ...quiet,
    });
    tracer.event({ type: "log" });
    tracer.event({
      type: "tool_call",
      started_at: "2026-09-20T09:00:00.000Z",
      ended_at: "2026-09-20T09:00:02.000Z",
    });
    await tracer.flush();
    expect(bodies[0]?.events?.map((e) => e.started_at)).toEqual([ISO, "2026-09-20T09:00:00.000Z"]);
  });

  it("keeps rows queued in order across a network failure and resends them", async () => {
    const { bodies, fetchImpl } = recordingFetch([
      () => {
        throw new Error("ECONNREFUSED");
      },
    ]);
    const tracer = createTracer({ adwId: "a", eventsLogPath, fetchImpl, ...quiet });
    tracer.event({ type: "log", name: "first" });
    tracer.phase({ phase_id: "p", status: "running" });
    await tracer.flush();
    tracer.event({ type: "log", name: "second" });
    await tracer.flush();

    expect(bodies).toHaveLength(2);
    expect(bodies[1]?.events?.map((e) => e.name)).toEqual(["first", "second"]);
    expect(bodies[1]?.phases).toHaveLength(1);
  });

  it("retries a 5xx but drops a 4xx the backend will never accept", async () => {
    const { fetchImpl } = recordingFetch([
      () => new Response("down", { status: 503 }),
      () => new Response("bad", { status: 400 }),
    ]);
    const tracer = createTracer({ adwId: "a", eventsLogPath, fetchImpl, ...quiet });
    tracer.event({ type: "log" });
    await tracer.flush(); // 503: kept
    await tracer.flush(); // 400: dropped
    await tracer.flush(); // nothing left
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("drops the oldest append-only row past maxQueue", async () => {
    const { bodies, fetchImpl } = recordingFetch();
    const tracer = createTracer({ adwId: "a", eventsLogPath, fetchImpl, maxQueue: 2, ...quiet });
    for (const name of ["a", "b", "c"]) tracer.event({ type: "log", name });
    await tracer.flush();
    expect(bodies[0]?.events?.map((e) => e.name)).toEqual(["b", "c"]);
  });

  it("splits events past the ingest route's 500-row cap across requests", async () => {
    const { bodies, fetchImpl } = recordingFetch();
    const tracer = createTracer({ adwId: "a", eventsLogPath, fetchImpl, ...quiet });
    for (let i = 0; i < 501; i++) tracer.event({ type: "log" });
    await tracer.flush();
    expect(bodies.map((b) => b.events?.length)).toEqual([500, 1]);
  });

  it("never throws into the caller even when fetch always rejects", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("down");
    });
    const tracer = createTracer({ adwId: "a", eventsLogPath, fetchImpl, ...quiet });
    expect(() => tracer.event({ type: "log" })).not.toThrow();
    await expect(tracer.flush()).resolves.toBeUndefined();
  });

  it("mirrors every event to events.jsonl regardless of the backend's health", () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("down");
    });
    const tracer = createTracer({ adwId: "a", eventsLogPath, fetchImpl, ...quiet });
    tracer.event({ type: "log", name: "one" });
    tracer.event({ type: "error", name: "two" });
    const lines = readFileSync(eventsLogPath, "utf8").trim().split("\n");
    expect(lines.map((l) => JSON.parse(l).name)).toEqual(["one", "two"]);
  });

  it("close() gives up at its deadline when the backend never recovers", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("down");
    });
    const tracer = createTracer({ adwId: "a", eventsLogPath, fetchImpl, ...quiet });
    tracer.event({ type: "log" });
    const started = Date.now();
    await tracer.close(50);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("close() flushes what is queued", async () => {
    const { bodies, fetchImpl } = recordingFetch();
    const tracer = createTracer({ adwId: "a", eventsLogPath, fetchImpl, ...quiet });
    tracer.run({ status: "success" });
    await tracer.close();
    expect(bodies).toHaveLength(1);
  });

  it("re-sends a running run's row as a heartbeat after a quiet stretch, and stops once it ends", async () => {
    const { bodies, fetchImpl } = recordingFetch();
    let clock = Date.parse(ISO);
    const now = () => new Date(clock);
    const tracer = createTracer({
      adwId: "a",
      eventsLogPath,
      fetchImpl,
      now,
      heartbeatMs: 15_000,
      ...quiet,
    });
    tracer.run({ adw_name: "adw_scout", status: "running", started_at: ISO });
    await tracer.flush();
    expect(bodies).toHaveLength(1);

    // quiet, but not for long enough
    clock += 10_000;
    await tracer.flush();
    expect(bodies).toHaveLength(1);

    clock += 5_000;
    await tracer.flush();
    expect(bodies).toHaveLength(2);
    expect(bodies[1]?.runs?.[0]).toMatchObject({ adw_id: "a", status: "running", started_at: ISO });
    expect(Number(bodies[1]?.runs?.[0]?.rev)).toBeGreaterThan(Number(bodies[0]?.runs?.[0]?.rev));

    tracer.run({ status: "success", ended_at: ISO });
    await tracer.flush();
    expect(bodies).toHaveLength(3);
    clock += 60_000;
    await tracer.flush();
    expect(bodies).toHaveLength(3);
  });
});
