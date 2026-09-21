import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type {
  FiltersResponse,
  SessionsResponse,
  SummaryResponse,
  TurnsResponse,
} from "../contract.ts";
import { migrate } from "../db/migrate.ts";
import { createTestSchema, DATABASE_URL } from "../db/test-db.ts";
import type { Db, Queryable } from "../db.ts";
import { post, request } from "../test-utils.ts";

const at = (time: string) => `2026-09-20T${time}.000Z`;

function turn(id: string, session: string, time: string, extra: Record<string, unknown> = {}) {
  const duration = (extra.duration_ms as number | undefined) ?? 1000;
  return {
    id,
    kind: "turn",
    occurred_at: at(time),
    session_id: session,
    started_at: at(time),
    ended_at: at(time),
    duration_ms: duration,
    tool_calls: 0,
    ...extra,
  };
}

function context(id: string, session: string, time: string, extra: Record<string, unknown> = {}) {
  return { id, kind: "context", occurred_at: at(time), session_id: session, ...extra };
}

const CLAUDE = { agent_id: "claude", agent_name: "Claude Code ACP" };
const OPENCODE = { agent_id: "opencode", agent_name: "OpenCode ACP" };
const TEAMS = { agent_id: "teams", agent_name: "Agents Teams" };

// Two claude sessions on two models, an agent that reports no tokens, and a team turn whose
// teammates ran on other agents. The numbers are chosen so the two easy mistakes (adding teammates
// on top of their turn, and summing a session's cumulative cost) give visibly wrong answers.
const FIXTURE = [
  // s1: sonnet, two turns, cost climbing 0.10 -> 0.30 (cumulative: the session cost is 0.30, not 0.40)
  turn("t1", "s1", "10:00:00", {
    ...CLAUDE,
    model: "sonnet",
    input_tokens: 10,
    output_tokens: 20,
    total_tokens: 30,
    duration_ms: 1000,
    first_chunk_ms: 200,
    tool_calls: 1,
  }),
  turn("t2", "s1", "10:05:00", {
    ...CLAUDE,
    model: "sonnet",
    input_tokens: 5,
    output_tokens: 5,
    total_tokens: 10,
    duration_ms: 3000,
    first_chunk_ms: 400,
    tool_calls: 2,
    error: "boom",
  }),
  context("c1", "s1", "10:00:01", {
    ...CLAUDE,
    model: "sonnet",
    context_used: 100,
    context_size: 1000,
    cost_amount: 0.1,
    cost_currency: "USD",
  }),
  context("c2", "s1", "10:05:01", {
    ...CLAUDE,
    model: "sonnet",
    context_used: 200,
    context_size: 1000,
    cost_amount: 0.3,
    cost_currency: "USD",
  }),
  // The latest snapshot streams in without a cost
  context("c3", "s1", "10:05:02", {
    ...CLAUDE,
    model: "sonnet",
    context_used: 210,
    context_size: 1000,
  }),

  // s4: opus
  turn("t4", "s4", "11:00:00", {
    ...CLAUDE,
    model: "opus",
    input_tokens: 3,
    output_tokens: 4,
    total_tokens: 7,
    duration_ms: 500,
  }),
  context("c4", "s4", "11:00:01", {
    ...CLAUDE,
    model: "opus",
    context_used: 50,
    context_size: 500,
    cost_amount: 0.2,
    cost_currency: "USD",
  }),

  // s2: an agent that reports no tokens and no context at all
  turn("t-oc", "s2", "12:00:00", { ...OPENCODE, model: "omni", duration_ms: 500 }),

  // s3: a team turn. Its 100 tokens already include the teammates' 30 + 40.
  turn("t-team", "s3", "13:00:00", {
    ...TEAMS,
    input_tokens: 30,
    output_tokens: 70,
    total_tokens: 100,
    duration_ms: 4000,
  }),
  {
    id: "t-team:geo",
    kind: "teammate",
    occurred_at: at("13:00:00"),
    parent_id: "t-team",
    session_id: "s3",
    ...CLAUDE,
    model: "sonnet",
    input_tokens: 10,
    output_tokens: 20,
    total_tokens: 30,
  },
  {
    id: "t-team:oc",
    kind: "teammate",
    occurred_at: at("13:00:00"),
    parent_id: "t-team",
    session_id: "s3",
    ...OPENCODE,
    input_tokens: 15,
    output_tokens: 25,
    total_tokens: 40,
  },
  context("c5", "s3", "13:00:01", {
    ...TEAMS,
    context_used: 10,
    context_size: 100,
    cost_amount: 1,
    cost_currency: "EUR",
  }),
];

const stubDb: Queryable = {
  query: async () => {
    throw new Error("a rejected request must not reach the database");
  },
};

describe("GET /api/observability: query validation", () => {
  test.each([
    ["/api/observability/summary?groupBy=bogus", "groupBy"],
    ["/api/observability/summary?from=yesterday", "from"],
    ["/api/observability/summary?to=2026-13-45", "to"],
    ["/api/observability/summary?limit=0", "limit"],
    ["/api/observability/summary?limit=abc", "limit"],
    ["/api/observability/sessions?limit=5000", "limit"],
    ["/api/observability/turns?limit=201", "limit"],
    ["/api/observability/turns?before=not-a-cursor", "before"],
  ])("%s is a 400 naming %s, without touching the database", async (path, field) => {
    const { status, body } = await request(stubDb, path);
    expect(status).toBe(400);
    expect(JSON.stringify(body.issues)).toContain(field);
  });
});

describe.skipIf(!DATABASE_URL)("GET /api/observability (needs OBSERVABILITY_DATABASE_URL)", () => {
  let db: Db;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ db, drop } = await createTestSchema());
    await migrate(db);
    const res = await request(db, "/api/observability/events", post({ events: FIXTURE }));
    expect(res.body).toEqual({ received: FIXTURE.length, inserted: FIXTURE.length });
  });
  afterAll(async () => {
    await drop();
  });

  const get = async <T>(path: string) => (await request(db, path)).body as unknown as T;
  const summary = (query = "") => get<SummaryResponse>(`/api/observability/summary?${query}`);
  const group = (response: SummaryResponse, key: string | null) => {
    const found = response.groups.find((g) => g.key === key);
    if (!found) throw new Error(`no group ${key}`);
    return found;
  };

  describe("summary", () => {
    test("groups by agent, newest first", async () => {
      const { groupBy, groups } = await summary("groupBy=agent");
      expect(groupBy).toBe("agent");
      expect(groups.map((g) => g.key)).toEqual(["teams", "opencode", "claude"]);
    });

    test("counts turn rows only, so a team's teammates are never added on top", async () => {
      const agents = await summary("groupBy=agent");
      // Claude's own turns: 30 + 10 + 7. The 30 tokens its teammate spent inside the team turn
      // belong to that turn's 100, not to Claude.
      expect(group(agents, "claude")).toMatchObject({
        turns: 3,
        reportingTurns: 3,
        inputTokens: 18,
        outputTokens: 29,
        totalTokens: 47,
        toolCalls: 3,
        errors: 1,
        label: "Claude Code ACP",
      });
      expect(group(agents, "teams").totalTokens).toBe(100);
      expect(group(agents, "opencode").totalTokens).toBe(0);
    });

    test("distinguishes an agent that reports no tokens from one that reported zero", async () => {
      const agents = await summary("groupBy=agent");
      expect(group(agents, "opencode")).toMatchObject({ turns: 1, reportingTurns: 0 });
    });

    test("computes latency percentiles from durations", async () => {
      const agents = await summary("groupBy=agent");
      // claude durations: 1000, 3000, 500
      expect(group(agents, "claude")).toMatchObject({
        medianMs: 1000,
        slowestMs: 3000,
        medianFirstChunkMs: 300,
      });
      // 95th percentile of 500, 1000, 3000 interpolates at position 1.9: 1000 + 0.9 * 2000
      expect(group(agents, "claude").p95Ms).toBe(2800);
    });

    test("a session's cost is its latest costed snapshot, not the sum of its snapshots", async () => {
      const agents = await summary("groupBy=agent");
      // s1 climbed 0.10 -> 0.30 (the newest snapshot omits cost) and s4 is 0.20: 0.50, not 0.60
      expect(group(agents, "claude").costsByCurrency.USD).toBeCloseTo(0.5, 8);
      expect(group(agents, "teams").costsByCurrency).toEqual({ EUR: 1 });
      expect(group(agents, "opencode").costsByCurrency).toEqual({});
    });

    test("keeps currencies apart", async () => {
      const models = await summary("groupBy=model");
      const all = models.groups.flatMap((g) => Object.keys(g.costsByCurrency));
      expect(all).toEqual(expect.arrayContaining(["USD", "EUR"]));
      for (const g of models.groups) {
        expect(Object.keys(g.costsByCurrency).length).toBeLessThanOrEqual(1);
      }
    });

    test("groups by model, with null as a group of its own", async () => {
      const models = await summary("groupBy=model");
      expect(models.groups.map((g) => g.key).sort()).toEqual(
        [null, "omni", "opus", "sonnet"].sort(),
      );
      expect(group(models, "sonnet")).toMatchObject({ turns: 2, totalTokens: 40 });
      expect(group(models, "sonnet").costsByCurrency.USD).toBeCloseTo(0.3, 8);
      expect(group(models, "opus")).toMatchObject({ turns: 1, totalTokens: 7 });
      // The team turn had no model: its own group, carrying its own cost
      expect(group(models, null)).toMatchObject({ turns: 1, totalTokens: 100, label: null });
      expect(group(models, null).costsByCurrency).toEqual({ EUR: 1 });
    });

    test("groups by session", async () => {
      const sessions = await summary("groupBy=session");
      expect(sessions.groups.map((g) => g.key).sort()).toEqual(["s1", "s2", "s3", "s4"]);
      expect(group(sessions, "s1")).toMatchObject({ turns: 2, totalTokens: 40 });
      expect(group(sessions, "s1").costsByCurrency.USD).toBeCloseTo(0.3, 8);
    });

    test("filters by agent, model and session", async () => {
      expect((await summary("groupBy=agent&agentId=claude")).groups.map((g) => g.key)).toEqual([
        "claude",
      ]);
      expect(group(await summary("groupBy=session&model=opus"), "s4").turns).toBe(1);
      expect((await summary("groupBy=session&sessionId=s2")).groups).toHaveLength(1);
    });

    test("filters by time, for turns and for cost alike", async () => {
      const early = await summary(`groupBy=agent&to=${at("10:02:00")}`);
      expect(group(early, "claude").turns).toBe(1);
      // Only the first snapshot falls in the window, so that is the session's cost
      expect(group(early, "claude").costsByCurrency.USD).toBeCloseTo(0.1, 8);

      const late = await summary(`groupBy=agent&from=${at("11:00:00")}`);
      expect(group(late, "claude")).toMatchObject({ turns: 1, totalTokens: 7 });
      expect(group(late, "claude").costsByCurrency.USD).toBeCloseTo(0.2, 8);
    });

    test("an empty filter means no filter", async () => {
      const filtered = await summary("groupBy=agent&agentId=&model=&from=");
      expect(filtered.groups).toHaveLength(3);
    });

    test("respects the limit", async () => {
      expect((await summary("groupBy=session&limit=2")).groups).toHaveLength(2);
    });

    test("defaults to grouping by agent", async () => {
      expect((await summary("")).groupBy).toBe("agent");
    });
  });

  describe("sessions", () => {
    const sessions = async (query = "") =>
      (await get<SessionsResponse>(`/api/observability/sessions?${query}`)).sessions;

    test("one rollup per session, most recently active first", async () => {
      expect((await sessions()).map((s) => s.sessionId)).toEqual(["s3", "s2", "s4", "s1"]);
    });

    test("reports occupancy from the latest snapshot and cost from the latest costed one", async () => {
      const s1 = (await sessions()).find((s) => s.sessionId === "s1");
      expect(s1).toMatchObject({
        agentId: "claude",
        agentName: "Claude Code ACP",
        model: "sonnet",
        turnsCount: 2,
        reportingTurns: 2,
        totalTokens: 40,
        contextUsed: 210,
        contextSize: 1000,
        hasUsage: true,
        latency: {
          turns: 2,
          medianMs: 2000,
          slowestMs: 3000,
          medianFirstChunkMs: 300,
          toolCalls: 3,
          errors: 1,
        },
      });
      expect(s1?.cost?.currency).toBe("USD");
      expect(s1?.cost?.amount).toBeCloseTo(0.3, 8);
      expect(s1?.firstAt).toBe(at("10:00:00"));
      expect(s1?.lastAt).toBe(at("10:05:02"));
    });

    test("a session whose agent reports nothing has no usage, but still has latency", async () => {
      const s2 = (await sessions()).find((s) => s.sessionId === "s2");
      expect(s2).toMatchObject({
        hasUsage: false,
        contextUsed: null,
        contextSize: null,
        cost: null,
        totalTokens: 0,
        turnsCount: 1,
        latency: { medianMs: 500, turns: 1 },
      });
    });

    test("a session with only a context snapshot still appears", async () => {
      await request(
        db,
        "/api/observability/events",
        post({
          events: [
            context("c-only", "s-only", "14:00:00", {
              ...CLAUDE,
              context_used: 5,
              context_size: 50,
            }),
          ],
        }),
      );
      const only = (await sessions()).find((s) => s.sessionId === "s-only");
      expect(only).toMatchObject({ turnsCount: 0, contextUsed: 5, hasUsage: true });
      await db.query("DELETE FROM observability_events WHERE id = 'c-only'");
    });

    test("filters and limits", async () => {
      expect((await sessions("agentId=claude")).map((s) => s.sessionId).sort()).toEqual([
        "s1",
        "s4",
      ]);
      expect(await sessions("limit=1")).toHaveLength(1);
    });
  });

  describe("turns", () => {
    const turns = (query = "") => get<TurnsResponse>(`/api/observability/turns?${query}`);

    test("newest first, with a team turn's members attached", async () => {
      const { turns: list, nextCursor } = await turns();
      expect(list.map((t) => t.id)).toEqual(["t-team", "t-oc", "t4", "t2", "t1"]);
      expect(nextCursor).toBeNull();

      const team = list[0];
      expect(team?.teammates.map((m) => m.id)).toEqual(["t-team:geo", "t-team:oc"]);
      expect(team?.teammates[0]).toMatchObject({
        agentId: "claude",
        model: "sonnet",
        totalTokens: 30,
      });
      expect(team?.teammates[1]).toMatchObject({ agentId: "opencode", totalTokens: 40 });
      // Teammates are shown beside the turn, and its own total is left as reported
      expect(team?.totalTokens).toBe(100);
      expect(list[1]?.teammates).toEqual([]);
    });

    test("shapes a turn for the UI: numbers, nulls and timestamps", async () => {
      const { turns: list } = await turns("sessionId=s1");
      const failed = list.find((t) => t.id === "t2");
      expect(failed).toMatchObject({
        sessionId: "s1",
        agentId: "claude",
        model: "sonnet",
        occurredAt: at("10:05:00"),
        durationMs: 3000,
        firstChunkMs: 400,
        toolCalls: 2,
        error: "boom",
        interrupted: false,
        inputTokens: 5,
        totalTokens: 10,
        thoughtTokens: null,
      });
      expect(typeof failed?.inputTokens).toBe("number");
    });

    test("pages by cursor without repeating or skipping a turn", async () => {
      const first = await turns("limit=2");
      expect(first.turns.map((t) => t.id)).toEqual(["t-team", "t-oc"]);
      expect(first.nextCursor).toEqual(expect.any(String));

      const second = await turns(`limit=2&before=${first.nextCursor}`);
      expect(second.turns.map((t) => t.id)).toEqual(["t4", "t2"]);

      const third = await turns(`limit=2&before=${second.nextCursor}`);
      expect(third.turns.map((t) => t.id)).toEqual(["t1"]);
      expect(third.nextCursor).toBeNull();
    });

    test("a turn that arrives between pages does not shift the next one", async () => {
      const first = await turns("limit=2");
      await request(
        db,
        "/api/observability/events",
        post({ events: [turn("t-new", "s5", "23:00:00", { ...CLAUDE, model: "sonnet" })] }),
      );
      const second = await turns(`limit=2&before=${first.nextCursor}`);
      expect(second.turns.map((t) => t.id)).toEqual(["t4", "t2"]);
      await db.query("DELETE FROM observability_events WHERE id = 't-new'");
    });

    test("filters by session and agent", async () => {
      expect((await turns("sessionId=s1")).turns.map((t) => t.id)).toEqual(["t2", "t1"]);
      expect((await turns("agentId=opencode")).turns.map((t) => t.id)).toEqual(["t-oc"]);
    });
  });

  describe("filters", () => {
    test("lists every agent and model seen", async () => {
      const options = await get<FiltersResponse>("/api/observability/filters");
      expect(options.agents).toEqual([
        { id: "claude", name: "Claude Code ACP" },
        { id: "opencode", name: "OpenCode ACP" },
        { id: "teams", name: "Agents Teams" },
      ]);
      expect(options.models).toEqual(["omni", "opus", "sonnet"]);
    });
  });
});
