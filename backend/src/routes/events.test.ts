import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { migrate } from "../db/migrate.ts";
import { createTestSchema, DATABASE_URL } from "../db/test-db.ts";
import type { Db, Queryable } from "../db.ts";
import { post, request } from "../test-utils.ts";

const ISO = "2026-09-20T10:00:00.000Z";

const turnRow = (overrides: Record<string, unknown> = {}) => ({
  id: "turn-1",
  kind: "turn",
  occurred_at: ISO,
  agent_id: "claude",
  agent_name: "Claude Code ACP",
  model: "sonnet",
  session_id: "sess-1",
  connection_url: "ws://localhost:3003/message",
  input_tokens: 10,
  output_tokens: 20,
  total_tokens: 30,
  started_at: ISO,
  ended_at: "2026-09-20T10:00:02.000Z",
  duration_ms: 2000,
  first_chunk_ms: 300,
  tool_calls: 2,
  stop_reason: "end_turn",
  interrupted: false,
  attributes: { agentInfo: { name: "claude-agent-acp" } },
  ...overrides,
});

const contextRow = (overrides: Record<string, unknown> = {}) => ({
  id: "ctx-1",
  kind: "context",
  occurred_at: ISO,
  agent_id: "claude",
  session_id: "sess-1",
  context_used: 1200,
  context_size: 200000,
  cost_amount: 0.42,
  cost_currency: "USD",
  ...overrides,
});

const teammateRow = (overrides: Record<string, unknown> = {}) => ({
  id: "turn-1:geo",
  kind: "teammate",
  occurred_at: ISO,
  parent_id: "turn-1",
  agent_id: "claude",
  session_id: "sess-1",
  input_tokens: 4,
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

async function rejected(row: unknown) {
  const { db, calls } = recordingDb();
  const { status, body } = await request(db, "/api/observability/events", post({ events: [row] }));
  expect(calls).toHaveLength(0); // nothing reaches the database
  return { status, body };
}

describe("POST /api/observability/events: validation", () => {
  test("accepts a mixed batch and reports what it stored", async () => {
    const { db, calls } = recordingDb(3);
    const { status, body } = await request(
      db,
      "/api/observability/events",
      post({ events: [turnRow(), contextRow(), teammateRow()] }),
    );

    expect(status).toBe(200);
    expect(body).toEqual({ received: 3, inserted: 3 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.text).toContain("ON CONFLICT (id) DO NOTHING");
    const sent = JSON.parse(calls[0]?.values?.[0] as string);
    expect(sent.map((e: { id: string }) => e.id)).toEqual(["turn-1", "ctx-1", "turn-1:geo"]);
  });

  test("passes rows to the database as one bound parameter, never inside the SQL", async () => {
    const { db, calls } = recordingDb();
    await request(
      db,
      "/api/observability/events",
      post({ events: [turnRow({ error: "'; DROP TABLE observability_events; --" })] }),
    );
    expect(calls[0]?.text).not.toContain("DROP TABLE");
    expect(calls[0]?.values).toHaveLength(1);
  });

  test("names the field that is wrong", async () => {
    const { status, body } = await rejected(turnRow({ kind: "bogus" }));
    expect(status).toBe(400);
    expect(body.error).toBe("invalid_request");
    expect(JSON.stringify(body.issues)).toContain("events.0.kind");
  });

  test.each([
    ["an empty batch", { events: [] }],
    ["no body fields", {}],
    ["a non-array", { events: "nope" }],
  ])("rejects %s", async (_name, payload) => {
    const { db, calls } = recordingDb();
    const { status } = await request(db, "/api/observability/events", post(payload));
    expect(status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  test("rejects more than 500 events", async () => {
    const events = Array.from({ length: 501 }, (_, i) => turnRow({ id: `t${i}` }));
    const { db } = recordingDb();
    const { status } = await request(db, "/api/observability/events", post({ events }));
    expect(status).toBe(400);
  });

  test.each([
    ["a missing id", turnRow({ id: undefined }), "events.0.id"],
    ["a timestamp that is not ISO", turnRow({ occurred_at: "yesterday" }), "occurred_at"],
    ["negative tokens", turnRow({ input_tokens: -1 }), "input_tokens"],
    ["fractional tokens", turnRow({ input_tokens: 1.5 }), "input_tokens"],
    ["tokens that are a string", turnRow({ total_tokens: "30" }), "total_tokens"],
    ["a duration past int32", turnRow({ duration_ms: 3_000_000_000 }), "duration_ms"],
    ["an empty agent id", turnRow({ agent_id: "" }), "agent_id"],
    ["a turn with no timing", turnRow({ started_at: undefined }), "started_at"],
    ["a turn with no duration", turnRow({ duration_ms: undefined }), "duration_ms"],
    ["a context row with no window", contextRow({ context_size: undefined }), "context_size"],
    ["a teammate with no parent", teammateRow({ parent_id: undefined }), "parent_id"],
    [
      "an agent turn with no context",
      teammateRow({ kind: "agent_turn", context_id: undefined }),
      "context_id",
    ],
    ["an unknown context kind", turnRow({ context_kind: "bogus" }), "context_kind"],
    ["attributes that are not an object", turnRow({ attributes: [1] }), "attributes"],
  ])("rejects %s", async (_name, row, field) => {
    const { status, body } = await rejected(row);
    expect(status).toBe(400);
    expect(JSON.stringify(body.issues)).toContain(field);
  });

  async function stored(row: unknown) {
    const { db, calls } = recordingDb();
    const { status } = await request(db, "/api/observability/events", post({ events: [row] }));
    expect(status).toBe(200);
    return JSON.parse(calls[0]?.values?.[0] as string)[0] as Record<string, unknown>;
  }

  test("a legacy teammate row is stored as an agent turn included in its parent", async () => {
    expect(
      await stored(teammateRow({ attributes: { role: "geo", memberName: "Geographer" } })),
    ).toMatchObject({
      kind: "agent_turn",
      included_in_parent: true,
      context_kind: "teammate",
      context_id: "sess-1:geo",
      context_parent_id: "sess-1",
      context_label: "Geographer",
      harness: "teams",
      vendor: "anthropic",
    });
  });

  test("fills the context and dimensions a row leaves out", async () => {
    expect(await stored(turnRow())).toMatchObject({
      context_id: "sess-1",
      context_kind: "session",
      harness: "direct",
      vendor: "anthropic",
      effort: null,
      included_in_parent: false,
    });
    expect(await stored(turnRow({ agent_id: "agy", model: "gemini-3.1-pro-high" }))).toMatchObject({
      model: "gemini-3.1-pro",
      effort: "high",
      vendor: "google",
    });
    expect(await stored(turnRow({ agent_id: "teams", model: null }))).toMatchObject({
      harness: "teams",
      vendor: null,
    });
  });

  test("says what an agent's token counts cover when the sender doesn't", async () => {
    expect(await stored(turnRow())).toMatchObject({
      usage_scope: "turn",
      thought_in_output: true,
    });
    // Their prompt response carries only the turn's last model call
    expect(await stored(turnRow({ agent_id: "codex", model: "gpt-5.5" }))).toMatchObject({
      usage_scope: "last_call",
      thought_in_output: true,
    });
    expect(await stored(turnRow({ agent_id: "opencode", model: null }))).toMatchObject({
      usage_scope: "last_call",
      thought_in_output: false,
    });
    expect(await stored(turnRow({ agent_id: "custom" }))).toMatchObject({
      usage_scope: "turn",
      thought_in_output: null,
    });
    // A snapshot has no tokens to describe
    expect(await stored(contextRow({ agent_id: "codex" }))).toMatchObject({
      usage_scope: "turn",
      thought_in_output: null,
    });
  });

  test("keeps the scope, source and turn detail a sender worked out", async () => {
    const detail = {
      agent_id: "codex",
      usage_scope: "turn",
      usage_source: "engine_log",
      thought_in_output: false,
      model_exact: "gpt-5.5-2026-08-01",
      model_calls: 5,
      first_output_ms: 120,
      permission_wait_ms: 4000,
      permission_requests: 2,
    };
    expect(await stored(turnRow(detail))).toMatchObject(detail);
    expect((await rejected(turnRow({ usage_scope: "sometimes" }))).status).toBe(400);
    expect((await rejected(turnRow({ permission_wait_ms: -1 }))).status).toBe(400);
  });

  test("keeps the dimensions the client sent", async () => {
    expect(
      await stored(
        turnRow({
          model: "gemini-3.1-pro-high",
          effort: "medium",
          vendor: "custom-vendor",
          harness: "custom",
          context_id: "ctx-9",
          context_kind: "subagent",
        }),
      ),
    ).toMatchObject({
      model: "gemini-3.1-pro-high",
      effort: "medium",
      vendor: "custom-vendor",
      harness: "custom",
      context_id: "ctx-9",
      context_kind: "subagent",
    });
  });

  test("a database failure is a 500 that does not leak the driver's message", async () => {
    const db: Queryable = {
      query: async () => {
        throw new Error('relation "observability_events" does not exist');
      },
    };
    const { status, body } = await request(
      db,
      "/api/observability/events",
      post({ events: [turnRow()] }),
    );
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("relation");
  });
});

describe.skipIf(!DATABASE_URL)(
  "POST /api/observability/events (needs OBSERVABILITY_DATABASE_URL)",
  () => {
    let db: Db;
    let drop: () => Promise<void>;

    beforeAll(async () => {
      ({ db, drop } = await createTestSchema());
      await migrate(db);
    });
    afterAll(async () => {
      await drop();
    });

    const send = (events: unknown[]) => request(db, "/api/observability/events", post({ events }));

    test("stores every column, and a batch sent twice is stored once", async () => {
      const batch = [turnRow(), contextRow(), teammateRow()];

      const first = await send(batch);
      expect(first.body).toEqual({ received: 3, inserted: 3 });
      const second = await send(batch);
      expect(second.body).toEqual({ received: 3, inserted: 0 });

      const { rows } = await db.query("SELECT count(*)::int AS n FROM observability_events");
      expect(rows).toEqual([{ n: 3 }]);

      const stored = (await db.query("SELECT * FROM observability_events WHERE id = 'turn-1'"))
        .rows[0] as Record<string, unknown>;
      expect(stored).toMatchObject({
        kind: "turn",
        agent_id: "claude",
        model: "sonnet",
        session_id: "sess-1",
        input_tokens: "10",
        total_tokens: "30",
        duration_ms: 2000,
        tool_calls: 2,
        stop_reason: "end_turn",
        interrupted: false,
        attributes: { agentInfo: { name: "claude-agent-acp" } },
      });
      expect((stored.occurred_at as Date).toISOString()).toBe(ISO);
      // The column default applies even though the JSON carried no received_at
      expect(stored.received_at).toBeInstanceOf(Date);
    });

    test("omitted optional fields are null, and omitted attributes default to an empty object", async () => {
      await send([
        contextRow({ id: "ctx-bare", cost_amount: undefined, cost_currency: undefined }),
      ]);
      const stored = (await db.query("SELECT * FROM observability_events WHERE id = 'ctx-bare'"))
        .rows[0] as Record<string, unknown>;

      expect(stored).toMatchObject({
        cost_amount: null,
        cost_currency: null,
        model: null,
        input_tokens: null,
        started_at: null,
        attributes: {},
      });
    });

    test("a batch that repeats an id inside itself stores it once", async () => {
      const res = await send([turnRow({ id: "dup" }), turnRow({ id: "dup" })]);
      expect(res.body).toEqual({ received: 2, inserted: 1 });
    });

    test("stores the context and dimension columns", async () => {
      await send([
        teammateRow({
          id: "agent-1",
          kind: "agent_turn",
          parent_id: null,
          context_id: "member-sess",
          context_parent_id: "sess-1",
          context_kind: "factory_agent",
          context_label: "Planner",
          harness: "software-factory",
          agent_id: "codex",
          model: "gpt-5",
          effort: "high",
        }),
      ]);
      const row = (await db.query("SELECT * FROM observability_events WHERE id = 'agent-1'"))
        .rows[0];
      expect(row).toMatchObject({
        kind: "agent_turn",
        context_id: "member-sess",
        context_parent_id: "sess-1",
        context_kind: "factory_agent",
        context_label: "Planner",
        harness: "software-factory",
        vendor: "openai",
        effort: "high",
        included_in_parent: false,
      });
    });

    test("stores what the counts cover and the turn's detail, and the defaults when left out", async () => {
      await send([
        turnRow({
          id: "detail",
          agent_id: "opencode",
          usage_scope: "turn",
          usage_source: "engine_log",
          model_exact: "omniroute/omini-unlimited",
          model_calls: 3,
          first_output_ms: 150,
          permission_wait_ms: 2500,
          permission_requests: 1,
        }),
        turnRow({ id: "plain", agent_id: "agy" }),
      ]);
      const { rows } = await db.query(
        `SELECT id, usage_scope, usage_source, thought_in_output, model_exact, model_calls,
                first_output_ms, permission_wait_ms, permission_requests
           FROM observability_events WHERE id IN ('detail', 'plain') ORDER BY id`,
      );
      expect(rows).toEqual([
        {
          id: "detail",
          usage_scope: "turn",
          usage_source: "engine_log",
          thought_in_output: false,
          model_exact: "omniroute/omini-unlimited",
          model_calls: 3,
          first_output_ms: 150,
          permission_wait_ms: 2500,
          permission_requests: 1,
        },
        {
          id: "plain",
          usage_scope: "turn",
          usage_source: null,
          thought_in_output: true,
          model_exact: null,
          model_calls: null,
          first_output_ms: null,
          permission_wait_ms: null,
          permission_requests: null,
        },
      ]);
    });

    test("cost keeps its precision", async () => {
      await send([contextRow({ id: "ctx-cost", cost_amount: 0.12345678 })]);
      const { rows } = await db.query(
        "SELECT cost_amount::text AS c FROM observability_events WHERE id = 'ctx-cost'",
      );
      expect(rows).toEqual([{ c: "0.12345678" }]);
    });
  },
);
