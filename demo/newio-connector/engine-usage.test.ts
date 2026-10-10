import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { codexTurnUsage, opencodeTurnUsage, wholeTurnUsage } from "./engine-usage.ts";

const T0 = Date.parse("2026-10-08T03:00:00.000Z");
const iso = (ms: number) => new Date(T0 + ms).toISOString();

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "engine-usage-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("a Codex turn, from its rollout file", () => {
  const SESSION = "01a0cb38-b891-7f40-a622-1974b9b78f6b";
  // Codex's own counts: input includes the cache, output includes the reasoning
  const counts = (input: number, cached: number, output: number, reasoning: number) => ({
    input_tokens: input,
    cached_input_tokens: cached,
    cache_write_input_tokens: 0,
    output_tokens: output,
    reasoning_output_tokens: reasoning,
    total_tokens: input + output,
  });
  const event = (at: number, payload: Record<string, unknown>) =>
    JSON.stringify({ timestamp: iso(at), type: "event_msg", payload });
  const call = (at: number, total: ReturnType<typeof counts>, last: ReturnType<typeof counts>) =>
    event(at, {
      type: "token_count",
      info: { total_token_usage: total, last_token_usage: last },
      rate_limits: {},
    });
  const context = (at: number, model: string) =>
    JSON.stringify({ timestamp: iso(at), type: "turn_context", payload: { model } });

  let env: Record<string, string>;
  beforeAll(async () => {
    env = { CODEX_HOME: path.join(dir, "codex") };
    const day = path.join(env.CODEX_HOME as string, "sessions", "2026", "10", "08");
    await mkdir(day, { recursive: true });
    await writeFile(
      path.join(day, `rollout-2026-10-08T03-00-00-${SESSION}.jsonl`),
      [
        JSON.stringify({ timestamp: iso(0), type: "session_meta", payload: { id: SESSION } }),
        // An earlier turn: one call
        event(1000, { type: "task_started" }),
        context(1001, "gpt-5.5"),
        call(3000, counts(40_000, 4000, 20, 0), counts(40_000, 4000, 20, 0)),
        event(3100, { type: "task_complete" }),
        // The turn asked about: three calls, on another model
        event(10_000, { type: "task_started" }),
        context(10_001, "gpt-6-luna"),
        call(12_000, counts(80_000, 34_000, 220, 60), counts(40_000, 30_000, 200, 60)),
        "not json at all",
        call(14_000, counts(125_000, 74_000, 520, 100), counts(45_000, 40_000, 300, 40)),
        call(16_000, counts(174_615, 114_320, 1125, 199), counts(49_615, 40_320, 605, 99)),
        event(16_100, { type: "task_complete" }),
      ].join("\n"),
    );
  });

  const window = (startedAt: number, endedAt: number, reportedTotal: number) => ({
    sessionId: SESSION,
    startedAt: T0 + startedAt,
    endedAt: T0 + endedAt,
    env,
    reported: { inputTokens: 0, outputTokens: 0, totalTokens: reportedTotal },
  });

  test("is everything the session's counter grew by, not just the last call", async () => {
    // The agent reported its last call: 49,615 in and 605 out
    expect(await codexTurnUsage(window(9900, 16_200, 50_220))).toEqual({
      usage: {
        // 134,615 input of which 110,320 came from the cache
        inputTokens: 24_295,
        cachedReadTokens: 110_320,
        outputTokens: 1105,
        thoughtTokens: 199,
        totalTokens: 135_720,
      },
      modelCalls: 3,
      modelExact: "gpt-6-luna",
    });
  });

  test("a turn of one call is that call", async () => {
    expect(await codexTurnUsage(window(900, 3200, 40_020))).toMatchObject({
      usage: { inputTokens: 36_000, cachedReadTokens: 4000, outputTokens: 20, totalTokens: 40_020 },
      modelCalls: 1,
      modelExact: "gpt-5.5",
    });
  });

  test("is not trusted when its last call is not the one the agent reported", async () => {
    expect(await codexTurnUsage(window(9900, 16_200, 12_345))).toBeNull();
  });

  test("is unknown for a turn the file has no task for, or a session with no file", async () => {
    expect(await codexTurnUsage(window(60_000, 70_000, 50_220))).toBeNull();
    expect(
      await codexTurnUsage({ ...window(9900, 16_200, 50_220), sessionId: "no-such-session" }),
    ).toBeNull();
  });
});

describe("an OpenCode turn, from its session database", () => {
  const SESSION = "ses_f3dc7846";
  const step = (parentID: string, input: number, output: number, read: number, extra = {}) => ({
    role: "assistant",
    parentID,
    providerID: "omniroute",
    modelID: "omini-unlimited",
    tokens: { input, output, reasoning: 0, cache: { read, write: 0 }, ...extra },
    cost: 0,
  });

  let env: Record<string, string>;
  beforeAll(async () => {
    env = { XDG_DATA_HOME: path.join(dir, "share") };
    await mkdir(path.join(env.XDG_DATA_HOME as string, "opencode"), { recursive: true });
    const db = new DatabaseSync(path.join(env.XDG_DATA_HOME as string, "opencode", "opencode.db"));
    db.exec(
      `CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL,
         time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL)`,
    );
    const insert = db.prepare("INSERT INTO message VALUES (?, ?, ?, ?, ?)");
    const add = (id: string, at: number, data: unknown, session = SESSION) =>
      insert.run(id, session, T0 + at, T0 + at, JSON.stringify(data));
    // An earlier turn, ending just before the next starts
    add("u1", 1000, { role: "user" });
    add("a1", 1100, step("u1", 20_000, 50, 0));
    // The turn asked about: three steps, the middle one with a total of its own
    add("u2", 5000, { role: "user" });
    add("a2", 5100, step("u2", 41_304, 655, 0));
    add("a3", 6000, step("u2", 41_983, 296, 0, { reasoning: 40, total: 42_319 }));
    add("a4", 7000, step("u2", 43_176, 204, 4098));
    // Another session's messages at the same moment
    add("x1", 5000, { role: "user" }, "ses_other");
    add("x2", 5100, step("x1", 9, 9, 9), "ses_other");
    db.close();
  });

  const window = (startedAt: number, endedAt: number, input: number, output: number) => ({
    sessionId: SESSION,
    startedAt: T0 + startedAt,
    endedAt: T0 + endedAt,
    env,
    reported: { inputTokens: input, outputTokens: output, totalTokens: input + output },
  });

  test("is the sum of the turn's model steps, not just the last", async () => {
    expect(await opencodeTurnUsage(window(4990, 8000, 43_176, 204))).toEqual({
      usage: {
        inputTokens: 126_463,
        outputTokens: 1155,
        thoughtTokens: 40,
        cachedReadTokens: 4098,
        cachedWriteTokens: 0,
        // The steps' own totals where they give one, else their parts added up
        totalTokens: 41_959 + 42_319 + 47_478,
      },
      modelCalls: 3,
      modelExact: "omniroute/omini-unlimited",
    });
  });

  test("leaves the turn before it out, however close they are", async () => {
    // The window's slack reaches back over the earlier turn's only step
    const whole = await opencodeTurnUsage(window(2000, 8000, 43_176, 204));
    expect(whole?.modelCalls).toBe(3);
    expect(await opencodeTurnUsage(window(900, 1500, 20_000, 50))).toMatchObject({
      usage: { inputTokens: 20_000, outputTokens: 50 },
      modelCalls: 1,
    });
  });

  test("is not trusted when its last step is not the one the agent reported", async () => {
    expect(await opencodeTurnUsage(window(4990, 8000, 1, 1))).toBeNull();
  });
});

describe("wholeTurnUsage", () => {
  const window = {
    sessionId: "s",
    startedAt: T0,
    endedAt: T0 + 1000,
    env: { HOME: "/nonexistent-home" },
    reported: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
  };

  test("is only for the agents that report less than the turn", async () => {
    expect(await wholeTurnUsage("claude-code", window)).toBeNull();
    expect(await wholeTurnUsage("agy", window)).toBeNull();
    expect(await wholeTurnUsage(undefined, window)).toBeNull();
  });

  test("is null, not an error, when the agent's record cannot be read", async () => {
    expect(await wholeTurnUsage("codex", window)).toBeNull();
    expect(await wholeTurnUsage("opencode", window)).toBeNull();
  });
});
