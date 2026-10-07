import { describe, expect, test, vi } from "vitest";
import type { ObservabilityEventRow } from "../lib/observability-events.ts";
import type { ObservabilityReporter } from "../lib/observability-reporter.ts";
import {
  createNewioObservability,
  type NewioScope,
  newioContextRow,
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
