import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type {
  FactoryEnvelopesResponse,
  FactoryGatesResponse,
  FactoryPromptsResponse,
  FactoryRunDetail,
  FactoryRunsResponse,
} from "../contract.ts";
import { migrate } from "../db/migrate.ts";
import { createTestSchema, DATABASE_URL } from "../db/test-db.ts";
import type { Db, Queryable } from "../db.ts";
import { sweepStaleRuns, upsertSql } from "../queries/factory.ts";
import { post, request } from "../test-utils.ts";

const ISO = "2026-09-20T10:00:00.000Z";
const LATER = "2026-09-20T10:05:00.000Z";

const runRow = (overrides: Record<string, unknown> = {}) => ({
  adw_id: "adw-1",
  adw_name: "adw_simple_sdlc",
  status: "running",
  started_at: ISO,
  ...overrides,
});

const phaseRow = (overrides: Record<string, unknown> = {}) => ({
  phase_id: "adw-1_01_request",
  adw_id: "adw-1",
  seq: 1,
  name: "request",
  kind: "engineer",
  owner: "dan",
  status: "running",
  started_at: ISO,
  ...overrides,
});

const agentRow = (overrides: Record<string, unknown> = {}) => ({
  adw_id: "adw-1",
  agent: "planner",
  coding_agent: "claude",
  color: "#a78bfa",
  ...overrides,
});

const eventRow = (overrides: Record<string, unknown> = {}) => ({
  event_id: "evt-1",
  adw_id: "adw-1",
  type: "phase_start",
  started_at: ISO,
  ...overrides,
});

const envelopeRow = (overrides: Record<string, unknown> = {}) => ({
  envelope_id: "env-1",
  adw_id: "adw-1",
  phase_id: "adw-1_02_plan",
  agent: "planner",
  output_type: "PlanOutput",
  payload: { status: "success" },
  valid: true,
  attempt: 1,
  ...overrides,
});

const gateRow = (overrides: Record<string, unknown> = {}) => ({
  id: "adw-1_02_plan:artifacts_exist:1",
  adw_id: "adw-1",
  phase_id: "adw-1_02_plan",
  attempt: 1,
  gate: "artifacts_exist",
  passed: true,
  checks: [{ item: "specs/plan.md", ok: true, note: "exists, 2.1KB" }],
  ...overrides,
});

const promptRow = (overrides: Record<string, unknown> = {}) => ({
  id: "adw-1_02_plan:planner",
  adw_id: "adw-1",
  phase_id: "adw-1_02_plan",
  agent: "planner",
  system_prompt: "# Planner",
  user_prompt: "Plan this",
  ...overrides,
});

function recordingDb(rowCount = 1) {
  const calls: Array<{ text: string; values: unknown[] | undefined }> = [];
  const db: Queryable = {
    query: async (text, values) => {
      calls.push({ text, values });
      return { rows: [], rowCount };
    },
  };
  return { db, calls };
}

async function rejectedIngest(body: unknown) {
  const { db, calls } = recordingDb();
  const { status, body: resBody } = await request(db, "/api/factory/ingest", post(body));
  expect(calls).toHaveLength(0);
  return { status, body: resBody };
}

describe("upsertSql", () => {
  const sql = upsertSql("factory_phases", ["phase_id"], ["phase_id", "status", "started_at"]);

  test("keeps a stored column when the row leaves it out", () => {
    expect(sql).toContain("started_at = COALESCE(EXCLUDED.started_at, factory_phases.started_at)");
  });

  test("collapses repeated keys to the highest rev before upserting", () => {
    expect(sql).toContain("SELECT DISTINCT ON (phase_id)");
    expect(sql).toContain("ORDER BY phase_id, COALESCE(rev, 0) DESC");
  });

  test("never regresses rev and never writes archived", () => {
    expect(sql).toContain("WHERE factory_phases.rev <= EXCLUDED.rev");
    expect(sql).not.toContain("archived");
  });
});

describe("POST /api/factory/ingest: validation", () => {
  test("accepts a mixed batch and reports what it stored", async () => {
    const { db, calls } = recordingDb(1);
    const { status, body } = await request(
      db,
      "/api/factory/ingest",
      post({
        runs: [runRow()],
        phases: [phaseRow()],
        agents: [agentRow()],
        events: [eventRow()],
        envelopes: [envelopeRow()],
        gates: [gateRow()],
        prompts: [promptRow()],
      }),
    );

    expect(status).toBe(200);
    expect(body).toEqual({
      inserted: { events: 1, envelopes: 1, gates: 1 },
      upserted: { runs: 1, phases: 1, agents: 1, prompts: 1 },
    });
    // one upsert/insert statement per non-empty array, then the heartbeat
    expect(calls).toHaveLength(8);
    expect(calls[7]?.text).toContain("heartbeat_at = now()");
    expect(calls[7]?.values).toEqual([["adw-1"]]);
  });

  test("accepts a partial phase row (a phase end carries only what changed)", async () => {
    const { db } = recordingDb(1);
    const { status } = await request(
      db,
      "/api/factory/ingest",
      post({
        phases: [{ phase_id: "adw-1_01_request", adw_id: "adw-1", status: "success", rev: 2 }],
      }),
    );
    expect(status).toBe(200);
  });

  test.each([
    ["an empty body", {}],
    ["every array empty", { runs: [], phases: [], events: [] }],
  ])("rejects %s", async (_name, body) => {
    const { status } = await rejectedIngest(body);
    expect(status).toBe(400);
  });

  test("rejects a run with a bad status", async () => {
    const { status, body } = await rejectedIngest({ runs: [runRow({ status: "failed" })] });
    expect(status).toBe(400);
    expect(JSON.stringify(body.issues)).toContain("status");
  });

  test("rejects a phase with a bad kind", async () => {
    const { status, body } = await rejectedIngest({ phases: [phaseRow({ kind: "plan" })] });
    expect(status).toBe(400);
    expect(JSON.stringify(body.issues)).toContain("kind");
  });

  test("rejects an event with a bad type", async () => {
    const { status, body } = await rejectedIngest({ events: [eventRow({ type: "run_start" })] });
    expect(status).toBe(400);
    expect(JSON.stringify(body.issues)).toContain("type");
  });

  test("rejects a gate check without its verdict", async () => {
    const { status } = await rejectedIngest({
      gates: [gateRow({ checks: [{ item: "specs/plan.md" }] })],
    });
    expect(status).toBe(400);
  });

  test("rejects more than 50 runs", async () => {
    const runs = Array.from({ length: 51 }, (_, i) => runRow({ adw_id: `adw-${i}` }));
    const { status } = await rejectedIngest({ runs });
    expect(status).toBe(400);
  });

  test("rejects more than 500 events", async () => {
    const events = Array.from({ length: 501 }, (_, i) => eventRow({ event_id: `evt-${i}` }));
    const { status } = await rejectedIngest({ events });
    expect(status).toBe(400);
  });
});

describe("POST /api/factory/runs/:adwId/archive: validation", () => {
  test("rejects a non-boolean archived", async () => {
    const { db, calls } = recordingDb();
    const { status } = await request(
      db,
      "/api/factory/runs/adw-1/archive",
      post({ archived: "yes" }),
    );
    expect(status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe.skipIf(!DATABASE_URL)("Software factory (needs OBSERVABILITY_DATABASE_URL)", () => {
  let db: Db;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ db, drop } = await createTestSchema());
    await migrate(db);
  });
  afterAll(async () => {
    await drop();
  });

  const ingest = (body: unknown) => request(db, "/api/factory/ingest", post(body));

  test("a resent event batch inserts nothing new", async () => {
    const events = [eventRow({ event_id: "evt-dup" })];
    const first = await ingest({ events });
    expect(first.body).toMatchObject({ inserted: { events: 1 } });
    const second = await ingest({ events });
    expect(second.body).toMatchObject({ inserted: { events: 0 } });

    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM factory_events WHERE event_id = 'evt-dup'",
    );
    expect(rows).toEqual([{ n: 1 }]);
  });

  test("a phase end without started_at/description keeps the ones its start wrote", async () => {
    await ingest({
      phases: [phaseRow({ phase_id: "p-sticky", description: "the request", rev: 1 })],
    });
    await ingest({
      phases: [
        { phase_id: "p-sticky", adw_id: "adw-1", status: "success", ended_at: LATER, rev: 2 },
      ],
    });

    const { rows } = await db.query(
      "SELECT status, description, started_at, ended_at, owner FROM factory_phases WHERE phase_id = 'p-sticky'",
    );
    expect(rows[0]).toMatchObject({ status: "success", description: "the request", owner: "dan" });
    expect((rows[0].started_at as Date).toISOString()).toBe(ISO);
    expect((rows[0].ended_at as Date).toISOString()).toBe(LATER);
  });

  test("the same key twice in one batch upserts once, at the highest rev", async () => {
    const res = await ingest({
      phases: [
        phaseRow({ phase_id: "p-dup", status: "running", rev: 1 }),
        phaseRow({ phase_id: "p-dup", status: "success", ended_at: LATER, rev: 2 }),
      ],
    });
    expect(res.status).toBe(200);
    const { rows } = await db.query("SELECT status FROM factory_phases WHERE phase_id = 'p-dup'");
    expect(rows).toEqual([{ status: "success" }]);
  });

  test("a lower rev never overwrites a stored run", async () => {
    await ingest({ runs: [runRow({ adw_id: "adw-rev", status: "running", rev: 5 })] });
    await ingest({ runs: [runRow({ adw_id: "adw-rev", status: "fail", rev: 2 })] });

    const { rows } = await db.query(
      "SELECT status, rev FROM factory_runs WHERE adw_id = 'adw-rev'",
    );
    expect(rows).toEqual([{ status: "running", rev: "5" }]);

    // an equal-or-higher rev does overwrite
    await ingest({ runs: [runRow({ adw_id: "adw-rev", status: "success", rev: 5 })] });
    const after = await db.query("SELECT status, rev FROM factory_runs WHERE adw_id = 'adw-rev'");
    expect(after.rows).toEqual([{ status: "success", rev: "5" }]);
  });

  test("archived survives a later run upsert", async () => {
    await ingest({ runs: [runRow({ adw_id: "adw-arch", rev: 1 })] });
    await request(db, "/api/factory/runs/adw-arch/archive", post({ archived: true }));
    await ingest({
      runs: [{ adw_id: "adw-arch", status: "success", total_tokens: 1200, rev: 2 }],
    });

    const { rows } = await db.query(
      "SELECT status, archived, total_tokens FROM factory_runs WHERE adw_id = 'adw-arch'",
    );
    expect(rows).toEqual([{ status: "success", archived: true, total_tokens: "1200" }]);
  });

  test("ingest stamps the heartbeat of every run its rows belong to", async () => {
    await ingest({ runs: [runRow({ adw_id: "adw-beat", rev: 1 })] });
    await db.query("UPDATE factory_runs SET heartbeat_at = NULL WHERE adw_id = 'adw-beat'");
    // an event alone is enough to show the process is alive
    await ingest({ events: [eventRow({ event_id: "evt-beat", adw_id: "adw-beat" })] });
    const { rows } = await db.query(
      "SELECT heartbeat_at FROM factory_runs WHERE adw_id = 'adw-beat'",
    );
    expect(rows[0].heartbeat_at).toBeInstanceOf(Date);
  });

  test("the sweep fails a silent running run and its running phases, and nothing else", async () => {
    await ingest({
      runs: [
        runRow({ adw_id: "adw-dead", rev: 1 }),
        runRow({ adw_id: "adw-live", rev: 1 }),
        runRow({ adw_id: "adw-done", status: "success", ended_at: LATER, rev: 1 }),
      ],
      phases: [
        phaseRow({ phase_id: "adw-dead_01", adw_id: "adw-dead", status: "success", rev: 1 }),
        phaseRow({ phase_id: "adw-dead_02", adw_id: "adw-dead", status: "running", rev: 1 }),
        phaseRow({ phase_id: "adw-dead_03", adw_id: "adw-dead", status: "queued", rev: 1 }),
        phaseRow({ phase_id: "adw-live_01", adw_id: "adw-live", status: "running", rev: 1 }),
      ],
    });
    await db.query(
      `UPDATE factory_runs SET heartbeat_at = now() - interval '2 minutes'
       WHERE adw_id IN ('adw-dead', 'adw-done')`,
    );

    const ended = await sweepStaleRuns(db, 60_000);
    expect(ended.map((r) => r.adwId)).toEqual(["adw-dead"]);
    expect(ended[0]?.lastSeen).not.toBeNull();

    const runs = await db.query(
      `SELECT adw_id, status, ended_at IS NOT NULL AS ended, error FROM factory_runs
       WHERE adw_id IN ('adw-dead', 'adw-live', 'adw-done') ORDER BY adw_id`,
    );
    expect(runs.rows.map((r) => [r.adw_id, r.status, r.ended])).toEqual([
      ["adw-dead", "fail", true],
      ["adw-done", "success", true],
      ["adw-live", "running", false],
    ]);
    expect(runs.rows[0].error).toMatch(/factory process stopped reporting \(last seen /);

    const phases = await db.query(
      `SELECT phase_id, status FROM factory_phases
       WHERE adw_id IN ('adw-dead', 'adw-live') ORDER BY phase_id`,
    );
    expect(phases.rows).toEqual([
      { phase_id: "adw-dead_01", status: "success" },
      { phase_id: "adw-dead_02", status: "fail" },
      { phase_id: "adw-dead_03", status: "queued" },
      { phase_id: "adw-live_01", status: "running" },
    ]);

    // a second sweep has nothing left to do
    expect((await sweepStaleRuns(db, 60_000)).map((r) => r.adwId)).not.toContain("adw-dead");

    // the process was alive after all: its next heartbeat (a higher rev) brings the run back
    await ingest({ runs: [runRow({ adw_id: "adw-dead", rev: 2 })] });
    const revived = await db.query("SELECT status FROM factory_runs WHERE adw_id = 'adw-dead'");
    expect(revived.rows).toEqual([{ status: "running" }]);
  });

  test("a run from before heartbeats is judged by its last update", async () => {
    await ingest({ runs: [runRow({ adw_id: "adw-legacy", rev: 1 })] });
    await db.query(
      `UPDATE factory_runs SET heartbeat_at = NULL, updated_at = now() - interval '1 day'
       WHERE adw_id = 'adw-legacy'`,
    );
    const ended = await sweepStaleRuns(db, 60_000);
    expect(ended).toContainEqual({ adwId: "adw-legacy", lastSeen: null });
    const { rows } = await db.query(
      "SELECT status, error FROM factory_runs WHERE adw_id = 'adw-legacy'",
    );
    expect(rows[0]).toMatchObject({ status: "fail" });
    expect(rows[0].error).toMatch(/no heartbeat/);
  });

  test("detail embeds phases, agents and the read/written usage", async () => {
    await ingest({
      runs: [
        runRow({ adw_id: "adw-detail", started_at: LATER, total_tokens: 900, total_cost: 0.5 }),
      ],
      phases: [phaseRow({ phase_id: "adw-detail_01_request", adw_id: "adw-detail" })],
      agents: [agentRow({ adw_id: "adw-detail" })],
      events: [
        eventRow({
          event_id: "adw-detail-end",
          adw_id: "adw-detail",
          type: "agent_end",
          payload: {
            usage: {
              input_tokens: 100,
              output_tokens: 40,
              cache_read_tokens: 500,
              cache_write_tokens: 20,
              total_tokens: 660,
              total_cost: 0.5,
            },
          },
        }),
      ],
    });

    const list = await request(db, "/api/factory/runs?limit=200");
    expect(list.status).toBe(200);
    const listed = (list.body as unknown as FactoryRunsResponse).runs.find(
      (r) => r.adwId === "adw-detail",
    );
    expect(listed?.phases).toHaveLength(1);
    expect(listed?.agents).toHaveLength(1);

    const detail = await request(db, "/api/factory/runs/adw-detail");
    expect(detail.status).toBe(200);
    const body = detail.body as unknown as FactoryRunDetail;
    expect(body).toMatchObject({ adwName: "adw_simple_sdlc", totalTokens: 900, totalCost: 0.5 });
    expect(body.phases[0]).toMatchObject({ kind: "engineer", owner: "dan", attempt: 0 });
    expect(body.agents[0]).toMatchObject({ agent: "planner", color: "#a78bfa" });
    expect(body.usage).toEqual({ read: 120, written: 40 });
  });

  test("404 for an unknown run", async () => {
    const detail = await request(db, "/api/factory/runs/no-such-run");
    expect(detail.status).toBe(404);
    expect(detail.body.error).toBe("not_found");

    const events = await request(db, "/api/factory/runs/no-such-run/events");
    expect(events.status).toBe(404);
  });

  test("archive round-trip", async () => {
    await ingest({ runs: [runRow({ adw_id: "adw-archive" })] });

    const archived = await request(
      db,
      "/api/factory/runs/adw-archive/archive",
      post({ archived: true }),
    );
    expect(archived.status).toBe(200);
    expect(archived.body).toEqual({ adwId: "adw-archive", archived: true });

    const hiddenFromList = await request(db, "/api/factory/runs?limit=200");
    expect(
      (hiddenFromList.body as unknown as FactoryRunsResponse).runs.some(
        (r) => r.adwId === "adw-archive",
      ),
    ).toBe(false);

    const shownWithFlag = await request(db, "/api/factory/runs?includeArchived=true&limit=200");
    expect(
      (shownWithFlag.body as unknown as FactoryRunsResponse).runs.some(
        (r) => r.adwId === "adw-archive",
      ),
    ).toBe(true);

    const archiveMissing = await request(
      db,
      "/api/factory/runs/no-such-run/archive",
      post({ archived: true }),
    );
    expect(archiveMissing.status).toBe(404);
  });

  test("events cursor paging and hasMore", async () => {
    await ingest({ runs: [runRow({ adw_id: "adw-events" })] });
    await ingest({
      events: Array.from({ length: 5 }, (_, i) =>
        eventRow({ event_id: `adw-events-evt-${i}`, adw_id: "adw-events" }),
      ),
    });

    const firstPage = await request(db, "/api/factory/runs/adw-events/events?limit=2");
    expect(firstPage.status).toBe(200);
    expect(firstPage.body.events).toHaveLength(2);
    expect(firstPage.body.hasMore).toBe(true);

    const secondPage = await request(
      db,
      `/api/factory/runs/adw-events/events?limit=2&after=${firstPage.body.nextCursor}`,
    );
    expect(secondPage.body.events).toHaveLength(2);
    expect(secondPage.body.hasMore).toBe(true);

    const thirdPage = await request(
      db,
      `/api/factory/runs/adw-events/events?limit=2&after=${secondPage.body.nextCursor}`,
    );
    expect(thirdPage.body.events).toHaveLength(1);
    expect(thirdPage.body.hasMore).toBe(false);

    const emptyPage = await request(
      db,
      `/api/factory/runs/adw-events/events?limit=2&after=${thirdPage.body.nextCursor}`,
    );
    expect(emptyPage.body.events).toHaveLength(0);
    expect(emptyPage.body.nextCursor).toBe(thirdPage.body.nextCursor);
  });

  test("envelopes, gates and prompts read back what was ingested", async () => {
    await ingest({
      runs: [runRow({ adw_id: "adw-artifacts" })],
      envelopes: [envelopeRow({ envelope_id: "adw-artifacts-env", adw_id: "adw-artifacts" })],
      gates: [gateRow({ id: "adw-artifacts:gate", adw_id: "adw-artifacts" })],
      prompts: [promptRow({ id: "adw-artifacts:prompt", adw_id: "adw-artifacts" })],
    });

    const envelopes = await request(db, "/api/factory/runs/adw-artifacts/envelopes");
    const envelopesBody = envelopes.body as unknown as FactoryEnvelopesResponse;
    expect(envelopesBody.envelopes).toHaveLength(1);
    expect(envelopesBody.envelopes[0]).toMatchObject({
      agent: "planner",
      outputType: "PlanOutput",
      valid: true,
      attempt: 1,
    });

    const gates = await request(db, "/api/factory/runs/adw-artifacts/gates");
    const gatesBody = gates.body as unknown as FactoryGatesResponse;
    expect(gatesBody.gates[0]).toMatchObject({
      gate: "artifacts_exist",
      passed: true,
      violations: [],
      checks: [{ item: "specs/plan.md", ok: true, note: "exists, 2.1KB" }],
    });

    const prompts = await request(
      db,
      "/api/factory/runs/adw-artifacts/phases/adw-1_02_plan/prompts",
    );
    expect(prompts.body as unknown as FactoryPromptsResponse).toEqual({
      agent: "planner",
      system: "# Planner",
      user: "Plan this",
    });

    const none = await request(db, "/api/factory/runs/adw-artifacts/phases/nope/prompts");
    expect(none.body).toEqual({ agent: null, system: null, user: null });
  });
});
