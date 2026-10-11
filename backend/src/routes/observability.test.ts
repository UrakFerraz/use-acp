import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type {
  ContextsResponse,
  ContextTimelineResponse,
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
    ["/api/observability/contexts?limit=501", "limit"],
    ["/api/observability/contexts?contextKind=bogus", "contextKind"],
    ["/api/observability/contexts/c1/timeline?after=not-a-cursor", "after"],
    ["/api/observability/contexts/c1/timeline?limit=2001", "limit"],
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
      expect(groups.map((g) => g.key).sort()).toEqual(["claude", "opencode", "teams"]);
      const lastAts = groups.map((g) => g.lastAt);
      expect(lastAts).toEqual([...lastAts].sort().reverse());
    });

    test("counts each token where it was spent, so a team's members are never added on top", async () => {
      const agents = await summary("groupBy=agent");
      // Claude's own turns (30 + 10 + 7) plus the 30 its teammate spent inside the team turn
      expect(group(agents, "claude")).toMatchObject({
        turns: 4,
        reportingTurns: 4,
        inputTokens: 28,
        outputTokens: 49,
        totalTokens: 77,
        toolCalls: 3,
        errors: 1,
        label: "Claude Code ACP",
      });
      // The team turn's 100 minus its members' 30 + 40: what the supervisor spent itself
      expect(group(agents, "teams").totalTokens).toBe(30);
      expect(group(agents, "opencode").totalTokens).toBe(40);
      const all = agents.groups.reduce((sum, g) => sum + g.totalTokens, 0);
      expect(all).toBe(30 + 10 + 7 + 100);
    });

    test("distinguishes an agent that reports no tokens from one that reported zero", async () => {
      const models = await summary("groupBy=model");
      expect(group(models, "omni")).toMatchObject({ turns: 1, reportingTurns: 0 });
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
      // s1's two turns plus the sonnet teammate's 30
      expect(group(models, "sonnet")).toMatchObject({ turns: 3, totalTokens: 70 });
      expect(group(models, "sonnet").costsByCurrency.USD).toBeCloseTo(0.3, 8);
      expect(group(models, "opus")).toMatchObject({ turns: 1, totalTokens: 7 });
      // The team supervisor's 30 and the model-less teammate's 40, carrying the team's cost
      expect(group(models, null)).toMatchObject({ turns: 2, totalTokens: 70, label: null });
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
      // t4, and the team member that ran on claude at 13:00
      expect(group(late, "claude")).toMatchObject({ turns: 2, totalTokens: 37 });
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
        harness: "direct",
        vendor: "anthropic",
        effort: null,
        turnsCount: 2,
        reportingTurns: 2,
        totalTokens: 40,
        contextUsed: 210,
        contextSize: 1000,
        contexts: 1,
        peakContextPercent: 21,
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
      expect(s1?.costsByCurrency.USD).toBeCloseTo(0.3, 8);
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
        costsByCurrency: {},
        peakContextPercent: null,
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

    test("a root context's label names its session, under the harness it was sent with", async () => {
      const newio = { ...CLAUDE, harness: "newio", context_label: "@vera · hub" };
      await request(
        db,
        "/api/observability/events",
        post({
          events: [
            turn("t-newio", "s-newio", "15:00:00", newio),
            context("c-newio", "s-newio", "15:00:01", {
              ...newio,
              context_used: 5,
              context_size: 50,
            }),
          ],
        }),
      );
      expect((await sessions("harness=newio")).map((s) => [s.sessionId, s.label])).toEqual([
        ["s-newio", "@vera · hub"],
      ]);
      // A teammate's label is its own, not the session's
      expect((await sessions()).find((s) => s.sessionId === "s3")?.label).toBeNull();
      await db.query("DELETE FROM observability_events WHERE session_id = 's-newio'");
    });

    test("a team session counts every window and all of its tokens once", async () => {
      const s3 = (await sessions()).find((s) => s.sessionId === "s3");
      expect(s3).toMatchObject({ harness: "teams", contexts: 3, totalTokens: 100, turnsCount: 1 });
    });

    test("filters and limits", async () => {
      // s3 too: one of its members ran on claude
      expect((await sessions("agentId=claude")).map((s) => s.sessionId).sort()).toEqual([
        "s1",
        "s3",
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
      expect(team?.children.map((m) => m.id)).toEqual(["t-team:geo", "t-team:oc"]);
      expect(team?.children[0]).toMatchObject({
        agentId: "claude",
        model: "sonnet",
        vendor: "anthropic",
        contextId: "s3:claude",
        costDelta: null,
        totalTokens: 30,
      });
      expect(team?.children[1]).toMatchObject({ agentId: "opencode", totalTokens: 40 });
      // Members are shown beside the turn, and its own total is left as reported
      expect(team?.totalTokens).toBe(100);
      expect(list[1]?.children).toEqual([]);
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
      expect(options.harnesses).toEqual(["direct", "teams"]);
      expect(options.vendors).toEqual(["anthropic"]);
      expect(options.efforts).toEqual([]);
    });
  });
});

// Context scopes: a team turn whose members ran on other models, a factory run whose agents are
// not inside any turn, a session whose model changed while its cost climbed, and cache hits by
// vendor. Each scenario has its own session, so the reads can be scoped with `sessionId=`.
const TEAM = { agent_id: "teams", harness: "teams" };
const member = (id: string, model: string, input: number, output: number) => ({
  id: `tt:${id}`,
  kind: "agent_turn",
  occurred_at: at("15:00:00"),
  parent_id: "tt",
  session_id: "team",
  context_id: `team:${id}`,
  context_parent_id: "team",
  context_kind: "teammate",
  context_label: id.toUpperCase(),
  included_in_parent: true,
  harness: "teams",
  agent_id: "claude",
  model,
  input_tokens: input,
  output_tokens: output,
  total_tokens: input + output,
});
const memberContext = (id: string, time: string, used: number, extra = {}) =>
  context(id, "team", time, {
    agent_id: "claude",
    model: "model-b",
    context_id: "team:b",
    context_parent_id: "team",
    context_kind: "teammate",
    context_label: "B",
    included_in_parent: true,
    harness: "teams",
    context_used: used,
    context_size: 1000,
    ...extra,
  });
const factoryTurn = (id: string, time: string, total: number) => ({
  id,
  kind: "agent_turn",
  occurred_at: at(time),
  session_id: "fac",
  context_id: "fac:planner",
  context_parent_id: "fac",
  context_kind: "factory_agent",
  context_label: "planner",
  harness: "software-factory",
  agent_id: "claude",
  model: "sonnet",
  total_tokens: total,
  input_tokens: total,
});
const costed = (id: string, session: string, time: string, amount: number, model: string) =>
  context(id, session, time, {
    ...CLAUDE,
    model,
    context_used: 1,
    context_size: 10,
    cost_amount: amount,
    cost_currency: "USD",
  });

const SCOPES = [
  turn("tt", "team", "15:00:00", {
    ...TEAM,
    model: "model-a",
    input_tokens: 600,
    output_tokens: 400,
    total_tokens: 1000,
  }),
  member("b", "model-b", 200, 100),
  { ...member("c", "model-c", 100, 100), agent_id: "codex" },
  context("team-ctx", "team", "15:00:01", {
    ...TEAM,
    model: "model-a",
    context_used: 10,
    context_size: 100,
    cost_amount: 0.5,
    cost_currency: "USD",
  }),
  memberContext("tt:b:ctx", "15:00:01", 100, { cost_amount: 0.05, cost_currency: "USD" }),
  memberContext("b2", "15:01:00", 500),
  // 500 -> 100 of a 1000 window: a compaction. 100 -> 150 is not.
  memberContext("b3", "15:02:00", 100),
  memberContext("b4", "15:03:00", 150),

  factoryTurn("f1", "16:00:00", 50),
  factoryTurn("f2", "16:05:00", 70),

  costed("k1", "cost", "17:00:00", 0.1, "model-x"),
  costed("k2", "cost", "17:01:00", 0.25, "model-x"),
  costed("k3", "cost", "17:02:00", 0.4, "model-y"),
  costed("r1", "reset", "17:00:00", 0.4, "model-x"),
  // The agent restarted its count
  costed("r2", "reset", "17:01:00", 0.05, "model-x"),

  // Input excludes the cache for every vendor, so the prompt was 20 + 60 + 20
  turn("ca", "cache-a", "18:00:00", {
    ...CLAUDE,
    model: "sonnet",
    input_tokens: 20,
    cached_read_tokens: 60,
    cached_write_tokens: 20,
    total_tokens: 110,
  }),
  // OpenAI, shaped like the codex-acp rows actually stored: total = input + output + cached reads
  // (9295 + 605 + 40320 = 50220), and the cached reads can exceed the input
  turn("co", "cache-o", "18:00:00", {
    agent_id: "codex",
    model: "gpt-5",
    input_tokens: 9295,
    output_tokens: 605,
    cached_read_tokens: 40320,
    total_tokens: 50220,
  }),
];

describe.skipIf(!DATABASE_URL)("context scopes (needs OBSERVABILITY_DATABASE_URL)", () => {
  let db: Db;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ db, drop } = await createTestSchema());
    await migrate(db);
    const res = await request(db, "/api/observability/events", post({ events: SCOPES }));
    expect(res.body).toEqual({ received: SCOPES.length, inserted: SCOPES.length });
  });
  afterAll(async () => {
    await drop();
  });

  const get = async <T>(path: string) => (await request(db, path)).body as unknown as T;
  const groups = async (query: string) =>
    Object.fromEntries(
      (await get<SummaryResponse>(`/api/observability/summary?${query}`)).groups.map((g) => [
        g.key,
        g,
      ]),
    );
  const session = async (id: string) =>
    (await get<SessionsResponse>(`/api/observability/sessions?sessionId=${id}`)).sessions[0];

  test("a team turn's tokens are credited to each member's model, and total the turn", async () => {
    const byModel = await groups("groupBy=model&sessionId=team");
    expect(byModel["model-a"]?.totalTokens).toBe(500);
    expect(byModel["model-b"]?.totalTokens).toBe(300);
    expect(byModel["model-c"]?.totalTokens).toBe(200);
    expect(byModel["model-a"]).toMatchObject({ inputTokens: 300, outputTokens: 200 });
    // One prompt in the root session, and the two member turns inside it
    expect((await groups("groupBy=session&sessionId=team")).team).toMatchObject({
      turns: 3,
      rootTurns: 1,
      agentTurns: 2,
    });

    expect(await session("team")).toMatchObject({
      totalTokens: 1000,
      turnsCount: 1,
      contexts: 3,
      // team:b's latest snapshot is 150 of 1000, fuller than the root's 10 of 100
      peakContextPercent: 15,
      // The members' costs are inside the team's
      cost: { amount: 0.5, currency: "USD" },
    });
  });

  test("a factory run's agent turns, inside no turn, are counted once", async () => {
    expect((await groups("groupBy=session&sessionId=fac")).fac).toMatchObject({
      turns: 2,
      totalTokens: 120,
    });
    expect(await session("fac")).toMatchObject({
      totalTokens: 120,
      turnsCount: 0,
      reportingTurns: 2,
      contexts: 1,
      harness: "software-factory",
      hasUsage: true,
    });
  });

  test("cost is the sum of deltas, credited to the model active at each snapshot", async () => {
    const byModel = await groups("groupBy=model&sessionId=cost");
    expect(byModel["model-x"]?.costsByCurrency.USD).toBeCloseTo(0.25, 8);
    expect(byModel["model-y"]?.costsByCurrency.USD).toBeCloseTo(0.15, 8);
    expect((await session("cost"))?.cost?.amount).toBeCloseTo(0.4, 8);

    // What was incurred after the first snapshot
    const late = await groups(`groupBy=session&sessionId=cost&from=${at("17:00:30")}`);
    expect(late.cost?.costsByCurrency.USD).toBeCloseTo(0.3, 8);
  });

  test("a cost that drops (the agent reset) adds the new amount", async () => {
    expect((await session("reset"))?.cost?.amount).toBeCloseTo(0.45, 8);
  });

  test("cache hit rate is cached reads over input plus cache, for every vendor", async () => {
    const anthropic = (await groups("groupBy=vendor&sessionId=cache-a")).anthropic;
    expect(anthropic).toMatchObject({ promptTokens: 100, cacheHitRate: 0.6 });
    // Not input alone, which would give a rate of 434%
    const openai = (await groups("groupBy=vendor&sessionId=cache-o")).openai;
    expect(openai).toMatchObject({ promptTokens: 49_615 });
    expect(openai?.cacheHitRate).toBeCloseTo(40_320 / 49_615, 8);
    expect((await session("cache-a"))?.cacheHitRate).toBe(0.6);
  });

  test("groups by harness, effort and context", async () => {
    expect(Object.keys(await groups("groupBy=harness")).sort()).toEqual([
      "direct",
      "software-factory",
      "teams",
    ]);
    const byContext = await groups("groupBy=context&sessionId=team");
    expect(byContext["team:b"]).toMatchObject({ label: "B", totalTokens: 300 });
    expect(byContext.team).toMatchObject({ label: "team", totalTokens: 500 });
    expect(Object.keys(await groups("groupBy=effort"))).toEqual(["null"]);
  });

  test("lists a session's root and child contexts", async () => {
    const { contexts } = await get<ContextsResponse>("/api/observability/contexts?sessionId=team");
    const byId = Object.fromEntries(contexts.map((c) => [c.contextId, c]));
    expect(Object.keys(byId).sort()).toEqual(["team", "team:b", "team:c"]);
    expect(byId.team).toMatchObject({
      parentContextId: null,
      kind: "session",
      harness: "teams",
      turns: 1,
      totalTokens: 500,
      used: 10,
      size: 100,
      percent: 10,
      includedInParent: false,
      costsByCurrency: { USD: 0.5 },
    });
    expect(byId["team:b"]).toMatchObject({
      parentContextId: "team",
      kind: "teammate",
      label: "B",
      model: "model-b",
      models: ["model-b"],
      turns: 1,
      totalTokens: 300,
      used: 150,
      size: 1000,
      peakUsed: 500,
      compactions: 1,
      includedInParent: true,
      costsByCurrency: { USD: 0.05 },
    });
    expect(byId["team:c"]).toMatchObject({
      parentContextId: "team",
      agentId: "codex",
      vendor: "openai",
      used: null,
      percent: null,
      compactions: 0,
    });
  });

  test("a context's latest saved report rides on a read of its session, and only there", async () => {
    const reported = (id: string, time: string, used: number, report?: unknown) =>
      context(id, "reported", time, {
        ...CLAUDE,
        context_used: used,
        context_size: 100,
        attributes: report === undefined ? {} : { contextReport: report },
      });
    const res = await request(
      db,
      "/api/observability/events",
      post({
        events: [
          reported("report-1", "20:00:00", 10, { usedTokens: 10 }),
          reported("report-2", "20:01:00", 20, { usedTokens: 20 }),
          // A later snapshot without one, and one that is not a report at all
          reported("report-3", "20:02:00", 30),
          reported("report-4", "20:03:00", 40, "nope"),
        ],
      }),
    );
    expect(res.body).toMatchObject({ inserted: 4 });

    const own = await get<ContextsResponse>("/api/observability/contexts?sessionId=reported");
    expect(own.contexts[0]).toMatchObject({
      used: 40,
      report: { at: at("20:01:00"), report: { usedTokens: 20 } },
    });
    const byContext = await get<ContextsResponse>("/api/observability/contexts?contextId=reported");
    expect(byContext.contexts[0]?.report?.report).toEqual({ usedTokens: 20 });
    // A session that saved none says so; a list across sessions carries no reports
    const team = await get<ContextsResponse>("/api/observability/contexts?sessionId=team");
    expect(team.contexts.every((c) => c.report === null)).toBe(true);
    const all = await get<ContextsResponse>("/api/observability/contexts");
    expect(all.contexts.some((c) => "report" in c)).toBe(false);
  });

  test("a team turn's child carries what its context cost during the turn", async () => {
    const { turns } = await get<TurnsResponse>("/api/observability/turns?sessionId=team");
    const b = turns[0]?.children.find((c) => c.id === "tt:b");
    expect(b).toMatchObject({ contextId: "team:b", contextLabel: "B", model: "model-b" });
    expect(b?.costDelta?.amount).toBeCloseTo(0.05, 8);
  });

  test("a context's timeline pages forward without gaps", async () => {
    const path = "/api/observability/contexts/team%3Ab/timeline";
    const all = await get<ContextTimelineResponse>(path);
    expect(all.points.map((p) => [p.kind, p.at])).toEqual([
      ["turn", at("15:00:00")],
      ["snapshot", at("15:00:01")],
      ["snapshot", at("15:01:00")],
      ["snapshot", at("15:02:00")],
      ["snapshot", at("15:03:00")],
    ]);
    expect(all.points[0]).toMatchObject({ turnId: "tt:b", totalTokens: 300, model: "model-b" });
    expect(all.points[1]).toMatchObject({ used: 100, size: 1000, costAmount: 0.05 });
    expect(all.nextCursor).toBeNull();

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor ? `?limit=2&after=${cursor}` : "?limit=2";
      const page: ContextTimelineResponse = await get<ContextTimelineResponse>(`${path}${query}`);
      expect(page.points.length).toBeLessThanOrEqual(2);
      seen.push(...page.points.map((p) => p.at));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all.points.map((p) => p.at));
  });
});

// One session per way an agent reports usage, each with the answer the stored rows would give if
// they were simply added up, so a rule that is not applied shows as a wrong number.
const AGY = { agent_id: "agy", agent_name: "Antigravity" };
const EXACT = [
  // cum: an agent that reports its conversation's running total (migration 012)
  turn("a1", "cum", "10:00:00", {
    ...AGY,
    usage_scope: "session_cumulative",
    input_tokens: 100,
    output_tokens: 10,
    thought_tokens: 4,
    cached_read_tokens: 50,
    total_tokens: 110,
  }),
  turn("a2", "cum", "10:01:00", {
    ...AGY,
    usage_scope: "session_cumulative",
    input_tokens: 250,
    output_tokens: 30,
    thought_tokens: 9,
    cached_read_tokens: 50,
    total_tokens: 280,
  }),
  // A turn that failed and reported nothing is no step in the running total
  turn("a3", "cum", "10:02:00", { ...AGY, usage_scope: "session_cumulative", error: "busy" }),
  // The total fell: the conversation started over, so this turn counts whole
  turn("a4", "cum", "10:03:00", {
    ...AGY,
    usage_scope: "session_cumulative",
    input_tokens: 40,
    output_tokens: 5,
    cached_read_tokens: 0,
    total_tokens: 45,
  }),

  // oc: only the last model call is reported, thought is beside output, cost is always zero
  turn("o1", "oc", "10:00:00", {
    ...OPENCODE,
    input_tokens: 1000,
    output_tokens: 10,
    thought_tokens: 30,
    cached_read_tokens: 200,
    total_tokens: 1240,
    duration_ms: 60_000,
    first_output_ms: 500,
    permission_wait_ms: 50_000,
    permission_requests: 1,
  }),
  context("oc-c1", "oc", "10:00:00", {
    ...OPENCODE,
    context_used: 10,
    context_size: 100,
    cost_amount: 0,
    cost_currency: "USD",
    attributes: { turnId: "o1" },
  }),
  turn("o2", "oc", "10:05:00", {
    ...OPENCODE,
    input_tokens: 2000,
    output_tokens: 20,
    total_tokens: 2020,
    duration_ms: 1000,
  }),
  // No turn id on the snapshot: it belongs to the latest turn to have started by then
  context("oc-c2", "oc", "10:05:01", {
    ...OPENCODE,
    context_used: 20,
    context_size: 100,
    cost_amount: 0,
    cost_currency: "USD",
  }),

  // cl: whole-turn usage, a cost that arrives while the turn runs, and a turn with no cost at all
  turn("c1", "cl", "10:00:10", {
    ...CLAUDE,
    model: "sonnet",
    model_exact: "claude-sonnet-5-5",
    model_calls: 3,
    started_at: at("10:00:00"),
    input_tokens: 5,
    output_tokens: 300,
    cached_read_tokens: 1000,
    cached_write_tokens: 200,
    total_tokens: 1505,
    duration_ms: 10_000,
    first_output_ms: 2000,
  }),
  context("cl-w1", "cl", "10:00:05", { ...CLAUDE, context_used: 900, context_size: 1000 }),
  context("cl-s1", "cl", "10:00:09", {
    ...CLAUDE,
    context_used: 900,
    context_size: 1000,
    cost_amount: 0.25,
    cost_currency: "USD",
  }),
  turn("c2", "cl", "10:10:05", {
    ...CLAUDE,
    model: "sonnet",
    started_at: at("10:10:00"),
    input_tokens: 5,
    output_tokens: 100,
    total_tokens: 105,
    duration_ms: 5000,
  }),
  context("cl-w2", "cl", "10:10:04", { ...CLAUDE, context_used: 100, context_size: 1000 }),
];

describe.skipIf(!DATABASE_URL)("exact usage (needs OBSERVABILITY_DATABASE_URL)", () => {
  let db: Db;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ db, drop } = await createTestSchema());
    await migrate(db);
    const res = await request(db, "/api/observability/events", post({ events: EXACT }));
    expect(res.body).toEqual({ received: EXACT.length, inserted: EXACT.length });
  });
  afterAll(async () => {
    await drop();
  });

  const get = async <T>(path: string) => (await request(db, path)).body as unknown as T;
  const byAgent = async () =>
    Object.fromEntries(
      (await get<SummaryResponse>("/api/observability/summary?groupBy=agent")).groups.map((g) => [
        g.key,
        g,
      ]),
    );
  const turnsOf = async (session: string) =>
    Object.fromEntries(
      (await get<TurnsResponse>(`/api/observability/turns?sessionId=${session}`)).turns.map((t) => [
        t.id,
        t,
      ]),
    );

  test("a running total counts as what it grew by, and what was stored stays as it was", async () => {
    // Added up as stored: input 390, output 45. The turns themselves: 100 + 150 + 40, 10 + 20 + 5
    expect((await byAgent()).agy).toMatchObject({
      turns: 4,
      reportingTurns: 3,
      inputTokens: 290,
      outputTokens: 35,
      thoughtTokens: 9,
      cachedReadTokens: 50,
      reportedTotalTokens: 325,
    });
    const turns = await turnsOf("cum");
    expect(turns.a2).toMatchObject({
      inputTokens: 150,
      outputTokens: 20,
      thoughtTokens: 5,
      cachedReadTokens: 0,
      usageScope: "session_cumulative",
    });
    expect(turns.a4).toMatchObject({ inputTokens: 40, outputTokens: 5 });
    expect(turns.a3).toMatchObject({ inputTokens: null, totalTokens: null });
    const stored = await db.query(
      "SELECT input_tokens::int AS input, total_tokens::int AS total FROM observability_events WHERE id = 'a2'",
    );
    expect(stored.rows).toEqual([{ input: 250, total: 280 }]);
  });

  test("the total is worked out from the parts, the same way for every agent", async () => {
    const groups = await byAgent();
    // agy's own total leaves its cache reads out: 110 + 170 + 45. Counted: 160 + 170 + 45
    expect(groups.agy).toMatchObject({ totalTokens: 375, reportedTotalTokens: 325 });
    // Thought is beside output only where the agent says so: 1000 + 10 + 200 + 30, and 2020
    expect(groups.opencode).toMatchObject({ totalTokens: 3260, thoughtTokens: 30 });
    // Inside output everywhere else, so it is not added again: 5 + 300 + 1000 + 200, and 105
    expect(groups.claude).toMatchObject({ totalTokens: 1610 });
    expect((await turnsOf("cl")).c1).toMatchObject({
      totalTokens: 1505,
      reportedTotalTokens: 1505,
      modelExact: "claude-sonnet-5-5",
      modelCalls: 3,
    });
  });

  test("an agent that reports only its last model call is counted as a lower bound", async () => {
    const groups = await byAgent();
    expect(groups.opencode).toMatchObject({ partialTurns: 2 });
    expect(groups.claude).toMatchObject({ partialTurns: 0 });
    const turns = await turnsOf("oc");
    expect(turns.o1).toMatchObject({ partial: true, usageScope: "last_call" });
    // One call's tokens over the whole turn's time would be no speed at all
    expect(turns.o1?.outputTokensPerSecond).toBeNull();
  });

  test("latency is also given without the time a turn waited on its owner", async () => {
    const { opencode } = await byAgent();
    // 60 s and 1 s on the clock; 10 s and 1 s of the agent's own time
    expect(opencode).toMatchObject({
      medianMs: 30_500,
      medianModelMs: 5500,
      permissionWaitMs: 50_000,
    });
    expect((await turnsOf("oc")).o1).toMatchObject({
      durationMs: 60_000,
      modelMs: 10_000,
      permissionWaitMs: 50_000,
      permissionRequests: 1,
      firstOutputMs: 500,
    });
    const [session] = (await get<SessionsResponse>("/api/observability/sessions?sessionId=oc"))
      .sessions;
    expect(session?.latency).toMatchObject({
      medianMs: 30_500,
      medianModelMs: 5500,
      permissionWaitMs: 50_000,
      permissionRequests: 1,
    });
  });

  test("output per second is over a turn's own time, from its first output", async () => {
    const turns = await turnsOf("cl");
    // 300 tokens in the 8 s after the first output; 100 in 5 s with no first output recorded
    expect(turns.c1?.outputTokensPerSecond).toBe(37.5);
    expect(turns.c2?.outputTokensPerSecond).toBe(20);
    expect((await byAgent()).claude?.medianOutputTokensPerSecond).toBe(28.75);
  });

  test("a turn's cost is what its snapshots added, whether or not they name the turn", async () => {
    const claude = await turnsOf("cl");
    expect(claude.c1).toMatchObject({ costState: "paid", costs: { USD: 0.25 } });
    expect(claude.c2).toMatchObject({ costState: "unreported", costs: {} });
    const opencode = await turnsOf("oc");
    expect(opencode.o1).toMatchObject({ costState: "zero", costs: { USD: 0 } });
    expect(opencode.o2).toMatchObject({ costState: "zero", costs: { USD: 0 } });
    expect((await turnsOf("cum")).a1).toMatchObject({ costState: "unreported" });
  });

  test("tokens are counted by what they cost: something, nothing, or not reported", async () => {
    const groups = await byAgent();
    expect(groups.opencode).toMatchObject({
      zeroCostTokens: 3260,
      paidTokens: 0,
      unreportedCostTokens: 0,
    });
    expect(groups.claude).toMatchObject({
      paidTokens: 1505,
      zeroCostTokens: 0,
      unreportedCostTokens: 105,
    });
    expect(groups.agy).toMatchObject({ zeroCostTokens: 0, unreportedCostTokens: 375 });
  });

  test("totals cover every session, not only the ones the list has room for", async () => {
    const { sessions, totals } = await get<SessionsResponse>("/api/observability/sessions?limit=1");
    expect(sessions).toHaveLength(1);
    expect(totals).toMatchObject({
      sessions: 3,
      turns: 8,
      totalTokens: 375 + 3260 + 1610,
      zeroCostTokens: 3260,
      paidTokens: 1505,
      unreportedCostTokens: 375 + 105,
      partialTurns: 2,
      errors: 1,
      costsByCurrency: { USD: 0.25 },
    });
  });

  test("a session's peak is the fullest any window has been, not only how full it is now", async () => {
    const [session] = (await get<SessionsResponse>("/api/observability/sessions?sessionId=cl"))
      .sessions;
    expect(session).toMatchObject({ peakContextPercent: 10, peakEverContextPercent: 90 });
  });
});
