import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type {
  FactoryEnvelopesResponse,
  FactoryGatesResponse,
  FactoryRunDetail,
  FactoryRunsResponse,
} from "../contract.ts";
import { migrate } from "../db/migrate.ts";
import { createTestSchema, DATABASE_URL } from "../db/test-db.ts";
import type { Db, Queryable } from "../db.ts";
import { post, request } from "../test-utils.ts";

const ISO = "2026-09-20T10:00:00.000Z";
const LATER = "2026-09-20T10:05:00.000Z";

const runRow = (overrides: Record<string, unknown> = {}) => ({
  adw_id: "adw-1",
  adw: "simple_sdlc",
  status: "running",
  started_at: ISO,
  ...overrides,
});

const phaseRow = (overrides: Record<string, unknown> = {}) => ({
  id: "adw-1_00_scout",
  adw_id: "adw-1",
  seq: 0,
  name: "scout",
  kind: "scout",
  status: "running",
  ...overrides,
});

const agentRow = (overrides: Record<string, unknown> = {}) => ({
  id: "adw-1:planner",
  adw_id: "adw-1",
  role: "planner",
  agent_id: "claude",
  status: "active",
  ...overrides,
});

const eventRow = (overrides: Record<string, unknown> = {}) => ({
  id: "evt-1",
  adw_id: "adw-1",
  type: "run_start",
  occurred_at: ISO,
  ...overrides,
});

const envelopeRow = (overrides: Record<string, unknown> = {}) => ({
  id: "adw-1_00_scout:planner:0",
  adw_id: "adw-1",
  phase_id: "adw-1_00_scout",
  role: "planner",
  valid: true,
  ...overrides,
});

const gateRow = (overrides: Record<string, unknown> = {}) => ({
  id: "adw-1_00_scout:gates:0",
  adw_id: "adw-1",
  phase_id: "adw-1_00_scout",
  passed: true,
  // The real client (demo/software-factory-acp/execute.ts) always sends `message`, as a string
  // or explicit null — never omitted — so the fixture matches that instead of a shape nothing
  // actually sends.
  checks: [{ name: "artifactsExist", passed: true, message: null }],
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
      }),
    );

    expect(status).toBe(200);
    expect(body).toEqual({
      inserted: { events: 1 },
      upserted: { runs: 1, phases: 1, agents: 1, envelopes: 1, gates: 1 },
    });
    // one upsert/insert statement per non-empty array
    expect(calls).toHaveLength(6);
  });

  test.each([
    ["an empty body", {}],
    ["every array empty", { runs: [], phases: [], events: [] }],
  ])("rejects %s", async (_name, body) => {
    const { status } = await rejectedIngest(body);
    expect(status).toBe(400);
  });

  test("rejects a run with a bad status", async () => {
    const { status, body } = await rejectedIngest({ runs: [runRow({ status: "bogus" })] });
    expect(status).toBe(400);
    expect(JSON.stringify(body.issues)).toContain("status");
  });

  test("rejects a phase with a bad kind", async () => {
    const { status, body } = await rejectedIngest({ phases: [phaseRow({ kind: "bogus" })] });
    expect(status).toBe(400);
    expect(JSON.stringify(body.issues)).toContain("kind");
  });

  test("rejects an event with a bad type", async () => {
    const { status, body } = await rejectedIngest({ events: [eventRow({ type: "bogus" })] });
    expect(status).toBe(400);
    expect(JSON.stringify(body.issues)).toContain("type");
  });

  test("rejects an agent session with a bad status", async () => {
    const { status, body } = await rejectedIngest({ agents: [agentRow({ status: "bogus" })] });
    expect(status).toBe(400);
    expect(JSON.stringify(body.issues)).toContain("status");
  });

  test("rejects more than 50 runs", async () => {
    const runs = Array.from({ length: 51 }, (_, i) => runRow({ adw_id: `adw-${i}` }));
    const { status } = await rejectedIngest({ runs });
    expect(status).toBe(400);
  });

  test("rejects more than 500 events", async () => {
    const events = Array.from({ length: 501 }, (_, i) => eventRow({ id: `evt-${i}` }));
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
    const events = [eventRow({ id: "evt-dup" })];
    const first = await ingest({ events });
    expect(first.body).toMatchObject({ inserted: { events: 1 } });
    const second = await ingest({ events });
    expect(second.body).toMatchObject({ inserted: { events: 0 } });

    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM factory_events WHERE id = 'evt-dup'",
    );
    expect(rows).toEqual([{ n: 1 }]);
  });

  test("a lower rev never overwrites a stored run", async () => {
    await ingest({ runs: [runRow({ adw_id: "adw-rev", status: "running", rev: 5 })] });
    await ingest({ runs: [runRow({ adw_id: "adw-rev", status: "failed", rev: 2 })] });

    const { rows } = await db.query(
      "SELECT status, rev FROM factory_runs WHERE adw_id = 'adw-rev'",
    );
    expect(rows).toEqual([{ status: "running", rev: "5" }]);

    // an equal-or-higher rev does overwrite
    await ingest({ runs: [runRow({ adw_id: "adw-rev", status: "success", rev: 5 })] });
    const after = await db.query("SELECT status, rev FROM factory_runs WHERE adw_id = 'adw-rev'");
    expect(after.rows).toEqual([{ status: "success", rev: "5" }]);
  });

  test("archived survives a later agent-session upsert", async () => {
    await ingest({ agents: [agentRow({ id: "agent-arch", status: "active", rev: 1 })] });
    const archiveRes = await request(
      db,
      "/api/factory/runs/adw-1/archive",
      post({ archived: true }),
    );
    // archive only touches factory_runs; simulate archiving the agent row directly to prove the
    // upsert never writes `archived`
    await db.query("UPDATE factory_agent_sessions SET archived = true WHERE id = 'agent-arch'");
    void archiveRes;

    await ingest({ agents: [agentRow({ id: "agent-arch", status: "closed", rev: 2 })] });
    const { rows } = await db.query(
      "SELECT status, archived FROM factory_agent_sessions WHERE id = 'agent-arch'",
    );
    expect(rows).toEqual([{ status: "closed", archived: true }]);
  });

  test("list and detail embed phases and agents", async () => {
    await ingest({
      runs: [runRow({ adw_id: "adw-detail", started_at: LATER })],
      phases: [phaseRow({ id: "adw-detail_00_scout", adw_id: "adw-detail" })],
      agents: [agentRow({ id: "adw-detail:planner", adw_id: "adw-detail" })],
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
    const detailBody = detail.body as unknown as FactoryRunDetail;
    expect(detailBody.phases).toHaveLength(1);
    expect(detailBody.agents).toHaveLength(1);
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

    const unarchived = await request(
      db,
      "/api/factory/runs/adw-archive/archive",
      post({ archived: false }),
    );
    expect(unarchived.body).toEqual({ adwId: "adw-archive", archived: false });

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
        eventRow({ id: `adw-events-evt-${i}`, adw_id: "adw-events", occurred_at: ISO }),
      ),
    });

    const firstPage = await request(db, "/api/factory/runs/adw-events/events?limit=2");
    expect(firstPage.status).toBe(200);
    expect(firstPage.body.events).toHaveLength(2);
    expect(firstPage.body.hasMore).toBe(true);
    const cursor = firstPage.body.nextCursor as number;

    const secondPage = await request(
      db,
      `/api/factory/runs/adw-events/events?limit=2&after=${cursor}`,
    );
    expect(secondPage.body.events).toHaveLength(2);
    expect(secondPage.body.hasMore).toBe(true);

    const thirdPage = await request(
      db,
      `/api/factory/runs/adw-events/events?limit=2&after=${secondPage.body.nextCursor}`,
    );
    expect(thirdPage.body.events).toHaveLength(1);
    expect(thirdPage.body.hasMore).toBe(false);

    // polling again from the tail cursor with nothing new yet returns an empty page, not an error
    const emptyPage = await request(
      db,
      `/api/factory/runs/adw-events/events?limit=2&after=${thirdPage.body.nextCursor}`,
    );
    expect(emptyPage.body.events).toHaveLength(0);
    expect(emptyPage.body.hasMore).toBe(false);
    expect(emptyPage.body.nextCursor).toBe(thirdPage.body.nextCursor);
  });

  test("envelopes and gates read back what was ingested", async () => {
    await ingest({
      runs: [runRow({ adw_id: "adw-artifacts" })],
      phases: [phaseRow({ id: "adw-artifacts_00_scout", adw_id: "adw-artifacts" })],
      envelopes: [
        envelopeRow({
          id: "adw-artifacts_00_scout:planner:0",
          adw_id: "adw-artifacts",
          phase_id: "adw-artifacts_00_scout",
        }),
      ],
      gates: [
        gateRow({
          id: "adw-artifacts_00_scout:gates:0",
          adw_id: "adw-artifacts",
          phase_id: "adw-artifacts_00_scout",
        }),
      ],
    });

    const envelopes = await request(db, "/api/factory/runs/adw-artifacts/envelopes");
    const envelopesBody = envelopes.body as unknown as FactoryEnvelopesResponse;
    expect(envelopesBody.envelopes).toHaveLength(1);
    expect(envelopesBody.envelopes[0]).toMatchObject({ role: "planner", valid: true });

    const gates = await request(db, "/api/factory/runs/adw-artifacts/gates");
    const gatesBody = gates.body as unknown as FactoryGatesResponse;
    expect(gatesBody.gates).toHaveLength(1);
    expect(gatesBody.gates[0]).toMatchObject({
      passed: true,
      checks: [{ name: "artifactsExist", passed: true, message: null }],
    });
  });
});
