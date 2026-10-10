import { describe, expect, test, vi } from "vitest";
import type { ObservabilityEventRow } from "../lib/observability-events.ts";
import type { ObservabilityReporter } from "../lib/observability-reporter.ts";
import {
  createNewioObservability,
  type NewioScope,
  newioContextRow,
  newioModelRows,
  newioTurnRow,
  observabilityEndpoint,
} from "./observability.ts";

const scope: NewioScope = {
  agent: {
    id: "agent-1",
    username: "vera",
    display_name: "Vera",
    runtime: { type: "claude-code" } as NewioScope["agent"]["runtime"],
  },
  sessionId: "acp-1",
  routeKey: "ws:w1",
  model: "sonnet",
  effort: "high",
};

const turn = {
  ...scope,
  id: "turn-1",
  startedAt: Date.parse("2026-10-05T10:00:00.000Z"),
  endedAt: Date.parse("2026-10-05T10:00:02.500Z"),
  firstChunkAt: Date.parse("2026-10-05T10:00:00.400Z"),
  toolCalls: 3,
  stopReason: "end_turn",
  usage: { inputTokens: 10, outputTokens: 20, totalTokens: 130, cachedReadTokens: 100 },
  error: null,
  conversationId: "w1",
  events: 2,
};

function fakeReporter(push: (rows: ObservabilityEventRow[]) => void = () => {}) {
  const rows: ObservabilityEventRow[] = [];
  const reporter: ObservabilityReporter = {
    push: (batch) => {
      push(batch);
      rows.push(...batch);
    },
    flush: vi.fn(async () => {}),
    pending: () => [],
    subscribe: () => () => {},
    subscribePending: () => () => {},
    dispose: vi.fn(),
  };
  return { reporter, rows };
}

describe("newio observability rows", () => {
  test("a turn is a root turn of its own session, under the newio harness", () => {
    expect(newioTurnRow(turn)).toMatchObject({
      id: "turn-1",
      kind: "turn",
      occurred_at: "2026-10-05T10:00:02.500Z",
      // The demo's id for Claude Code, so both land in one filter
      agent_id: "claude",
      agent_name: "Claude Code",
      model: "sonnet",
      effort: "high",
      session_id: "acp-1",
      context_id: "acp-1",
      context_parent_id: null,
      context_kind: "session",
      context_label: "@vera · ws:w1",
      harness: "newio",
      included_in_parent: false,
      input_tokens: 10,
      output_tokens: 20,
      thought_tokens: null,
      cached_read_tokens: 100,
      total_tokens: 130,
      started_at: "2026-10-05T10:00:00.000Z",
      ended_at: "2026-10-05T10:00:02.500Z",
      duration_ms: 2500,
      first_chunk_ms: 400,
      tool_calls: 3,
      stop_reason: "end_turn",
      error: null,
      interrupted: false,
      attributes: {
        newioAgentId: "agent-1",
        username: "vera",
        displayName: "Vera",
        routeKey: "ws:w1",
        sessionKind: "spoke",
        conversationId: "w1",
        events: 2,
        internal: false,
      },
    });
  });

  test("a failed, cancelled or silent turn still has its timing, and null tokens", () => {
    const row = newioTurnRow({
      ...turn,
      usage: null,
      firstChunkAt: null,
      stopReason: null,
      error: "boom",
      conversationId: null,
    });
    expect(row).toMatchObject({
      total_tokens: null,
      first_chunk_ms: null,
      stop_reason: null,
      error: "boom",
      interrupted: false,
      duration_ms: 2500,
    });
    expect(row.attributes).toMatchObject({ internal: true, conversationId: null });
    expect(newioTurnRow({ ...turn, stopReason: "cancelled" }).interrupted).toBe(true);
  });

  test("a snapshot carries the window, the running cost and the turn it was taken in", () => {
    const at = Date.parse("2026-10-05T10:00:01.000Z");
    expect(
      newioContextRow({
        ...scope,
        id: "ctx-1",
        at,
        usage: { used: 1200, size: 200_000, cost: { amount: 0.25, currency: "USD" } },
        turnId: "turn-1",
      }),
    ).toMatchObject({
      id: "ctx-1",
      kind: "context",
      occurred_at: "2026-10-05T10:00:01.000Z",
      session_id: "acp-1",
      context_id: "acp-1",
      harness: "newio",
      context_used: 1200,
      context_size: 200_000,
      cost_amount: 0.25,
      cost_currency: "USD",
      attributes: { routeKey: "ws:w1", turnId: "turn-1" },
    });
    const bare = newioContextRow({
      ...scope,
      id: "ctx-2",
      at,
      usage: { used: 1, size: 2 },
      turnId: null,
    });
    expect(bare).toMatchObject({ cost_amount: null, cost_currency: null });
    expect(bare.attributes).not.toHaveProperty("turnId");
  });

  test("an agent type the demo has no other id for keeps its own", () => {
    const codex = { ...scope.agent, runtime: { type: "codex" } as NewioScope["agent"]["runtime"] };
    expect(newioTurnRow({ ...turn, agent: codex })).toMatchObject({
      agent_id: "codex",
      agent_name: "Codex",
    });
  });
});

describe("observabilityEndpoint", () => {
  test("is the events route of the backend behind NEWIO_API", () => {
    expect(observabilityEndpoint("http://127.0.0.1:3010/api/newio", {})).toBe(
      "http://127.0.0.1:3010/api/observability/events",
    );
  });

  test("NEWIO_OBSERVABILITY_URL wins", () => {
    expect(
      observabilityEndpoint("http://127.0.0.1:3010/api/newio", {
        NEWIO_OBSERVABILITY_URL: " http://elsewhere/events ",
      }),
    ).toBe("http://elsewhere/events");
  });
});

describe("createNewioObservability", () => {
  test("pushes one row per turn and per snapshot", () => {
    const { reporter, rows } = fakeReporter();
    const observability = createNewioObservability({ reporter });
    observability.turn(turn);
    observability.context({
      ...scope,
      id: "ctx-1",
      at: 0,
      usage: { used: 1, size: 2 },
      turnId: null,
    });
    expect(rows.map((row) => [row.id, row.kind])).toEqual([
      ["turn-1", "turn"],
      ["ctx-1", "context"],
    ]);
  });

  test("a reporter that throws never reaches the turn", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { reporter } = fakeReporter(() => {
      throw new Error("queue broke");
    });
    const observability = createNewioObservability({ reporter });
    expect(() => observability.turn(turn)).not.toThrow();
    expect(error).toHaveBeenCalled();
    await observability.close();
    expect(reporter.dispose).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("what a turn's row keeps beyond its tokens", () => {
  const at = (ms: number) => turn.startedAt + ms;

  test("the wait on the owner, and both of its first outputs", () => {
    const row = newioTurnRow({
      ...turn,
      firstOutputAt: at(150),
      firstChunkAt: at(900),
      permissionWaitMs: 1200,
      permissionRequests: 2,
    });
    expect(row).toMatchObject({
      duration_ms: 2500,
      // The first thing it produced (thinking), and the first chunk of its answer
      first_output_ms: 150,
      first_chunk_ms: 900,
      permission_wait_ms: 1200,
      permission_requests: 2,
    });
    expect(newioTurnRow(turn)).toMatchObject({
      first_output_ms: null,
      permission_wait_ms: null,
      permission_requests: null,
    });
  });

  test("where the counts came from, and nothing about their scope unless the agent says", () => {
    expect(newioTurnRow(turn)).toMatchObject({ usage_source: "acp" });
    expect(newioTurnRow(turn)).not.toHaveProperty("usage_scope");
    expect(newioTurnRow({ ...turn, usage: null })).toMatchObject({ usage_source: null });
  });

  test("the model that answered, the adapter that ran it, and the response's own notes", () => {
    const meta = { quota: { model_usage: [{ model: "claude-sonnet-5-5", token_count: {} }] } };
    const agentInfo = { name: "@agentclientprotocol/claude-agent-acp", version: "0.86.0" };
    const row = newioTurnRow({ ...turn, meta, agentInfo });
    expect(row).toMatchObject({ model: "sonnet", model_exact: "claude-sonnet-5-5" });
    expect(row.attributes).toMatchObject({ meta, agentInfo });
    expect(newioTurnRow(turn).attributes).not.toHaveProperty("meta");
  });

  test("the agy bridge's model calls, and its warning that the usage is a running total", () => {
    expect(
      newioTurnRow({ ...turn, meta: { "use-acp/agy": { runs: 1, modelTurns: 3 } } }),
    ).toMatchObject({ model_calls: 3 });
    expect(
      newioTurnRow({
        ...turn,
        meta: { "use-acp/agy": { runs: 1, modelTurns: 0, usageScope: "session_cumulative" } },
      }),
    ).toMatchObject({ usage_scope: "session_cumulative", model_calls: null });
  });

  test("a snapshot keeps the model its update names, and the update's notes", () => {
    const meta = { "_claude/model": "claude-opus-5-5" };
    const row = newioContextRow({
      ...scope,
      id: "ctx-9",
      at: at(100),
      usage: { used: 10, size: 100 },
      turnId: "turn-1",
      meta,
    });
    expect(row).toMatchObject({ model: "sonnet", model_exact: "claude-opus-5-5" });
    expect(row.attributes).toMatchObject({ turnId: "turn-1", meta });
  });

  test("a turn read whole from the agent's own record says so, and keeps what it reported", () => {
    const reportedUsage = { inputTokens: 13_812, outputTokens: 646, totalTokens: 14_458 };
    const row = newioTurnRow({
      ...turn,
      usage: { inputTokens: 126_463, outputTokens: 1646, totalTokens: 152_679 },
      usageScope: "turn",
      usageSource: "engine_log",
      modelCalls: 5,
      modelExact: "omniroute/omini-unlimited",
      reportedUsage,
    });
    expect(row).toMatchObject({
      input_tokens: 126_463,
      total_tokens: 152_679,
      usage_scope: "turn",
      usage_source: "engine_log",
      model_calls: 5,
      model_exact: "omniroute/omini-unlimited",
    });
    expect(row.attributes).toMatchObject({ reportedUsage });
  });

  test("a second model that worked during the turn gets a row of its own, on top of the turn's", () => {
    const meta = {
      quota: {
        token_count: { totalTokens: 130 },
        model_usage: [
          { model: "claude-sonnet-5-5", token_count: { totalTokens: 130 } },
          {
            model: "claude-haiku-4-5",
            token_count: { inputTokens: 935, outputTokens: 14, totalTokens: 949 },
          },
        ],
      },
    };
    expect(newioTurnRow({ ...turn, meta })).toMatchObject({ model_exact: "claude-sonnet-5-5" });
    expect(newioModelRows({ ...turn, meta })).toEqual([
      expect.objectContaining({
        id: "turn-1:claude-haiku-4-5",
        kind: "agent_turn",
        parent_id: "turn-1",
        session_id: "acp-1",
        context_id: "acp-1:claude-haiku-4-5",
        context_parent_id: "acp-1",
        context_kind: "subagent",
        context_label: "claude-haiku-4-5",
        harness: "newio",
        agent_id: "claude",
        model: "claude-haiku-4-5",
        effort: null,
        // The turn's own usage leaves these tokens out
        included_in_parent: false,
        input_tokens: 935,
        output_tokens: 14,
        total_tokens: 949,
        usage_scope: "turn",
      }),
    ]);
    expect(newioModelRows(turn)).toEqual([]);
  });

  test("the reporter gets the turn and its other models together", () => {
    const { reporter, rows } = fakeReporter();
    const observability = createNewioObservability({ reporter });
    observability.turn({
      ...turn,
      meta: {
        quota: {
          token_count: { totalTokens: 130 },
          model_usage: [
            { model: "claude-sonnet-5-5", token_count: { totalTokens: 130 } },
            { model: "claude-haiku-4-5", token_count: { totalTokens: 949 } },
          ],
        },
      },
    });
    expect(rows.map((row) => [row.kind, row.id])).toEqual([
      ["turn", "turn-1"],
      ["agent_turn", "turn-1:claude-haiku-4-5"],
    ]);
  });
});
