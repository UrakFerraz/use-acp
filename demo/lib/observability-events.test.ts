import { describe, expect, test } from "vitest";
import type { ObservabilityRecord } from "../../src/observability.js";
import type { TurnTiming } from "../../src/state/types.js";
import type { MemberSpec } from "../teams-acp/teams.ts";
import { agentForUrl, contextReportRow, toObservabilityEvents } from "./observability-events.js";

const CLAUDE = { id: "claude", name: "Claude Code" };

function turn(overrides: Partial<Extract<ObservabilityRecord, { kind: "turn" }>> = {}) {
  const timing: TurnTiming = {
    id: "turn-1",
    startedAt: Date.parse("2026-09-20T10:00:00Z"),
    endedAt: Date.parse("2026-09-20T10:00:02.5Z"),
    durationMs: 2500,
    firstChunkMs: 400,
    toolCalls: 3,
    stopReason: "end_turn",
  };
  return {
    kind: "turn",
    id: "turn-1",
    sessionId: "sess-1",
    connectionUrl: "ws://localhost:3003/message",
    occurredAt: Date.parse("2026-09-20T10:00:02.5Z"),
    model: "sonnet",
    effort: null,
    agentInfo: null,
    timing,
    usage: null,
    meta: null,
    ...overrides,
  } as ObservabilityRecord;
}

describe("agentForUrl", () => {
  test("finds a demo agent by its socket url", () => {
    expect(agentForUrl("ws://localhost:3003/message")).toEqual(CLAUDE);
  });

  test("resolves the custom agent through the url the user typed", () => {
    expect(agentForUrl("ws://example.test/x", "ws://example.test/x")?.id).toBe("custom");
    expect(agentForUrl("ws://example.test/x")).toBeNull();
  });
});

describe("contextReportRow", () => {
  const session = {
    sessionId: "sess-1",
    connectionUrl: "ws://localhost:3003/message",
    model: "opus",
    effort: "high",
    usage: { used: 40_000, size: 200_000 },
  };
  const report = { usedTokens: 13_400, maxTokens: 1_000_000, categories: [] };

  test("saves the report on a snapshot of the session's own window, with its latest reading", () => {
    const row = contextReportRow(session, CLAUDE, report, Date.parse("2026-09-20T10:00:00Z"));
    expect(row).toMatchObject({
      kind: "context",
      occurred_at: "2026-09-20T10:00:00.000Z",
      agent_id: "claude",
      session_id: "sess-1",
      context_id: "sess-1",
      context_kind: "session",
      harness: "direct",
      model: "opus",
      effort: "high",
      context_used: 40_000,
      context_size: 200_000,
      // No cost: the row says nothing new about what the session spent
      cost_amount: null,
      attributes: { contextReport: report },
    });
    expect(row.id).not.toBe(contextReportRow(session, CLAUDE, report).id);
  });

  test("falls back to the report's own totals when the tab has no reading", () => {
    const row = contextReportRow({ ...session, usage: null }, null, report);
    expect(row).toMatchObject({
      agent_id: "unknown",
      context_used: 13_400,
      context_size: 1_000_000,
    });
  });
});

describe("toObservabilityEvents: turns", () => {
  test("maps timing, tokens and segmentation onto one row", () => {
    const [row, ...rest] = toObservabilityEvents(
      turn({
        usage: {
          totalTokens: 30,
          inputTokens: 10,
          outputTokens: 20,
          cachedReadTokens: 4,
        },
      }),
      CLAUDE,
    );
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      id: "turn-1",
      kind: "turn",
      occurred_at: "2026-09-20T10:00:02.500Z",
      parent_id: null,
      agent_id: "claude",
      agent_name: "Claude Code",
      model: "sonnet",
      session_id: "sess-1",
      connection_url: "ws://localhost:3003/message",
      input_tokens: 10,
      output_tokens: 20,
      total_tokens: 30,
      cached_read_tokens: 4,
      thought_tokens: null,
      started_at: "2026-09-20T10:00:00.000Z",
      ended_at: "2026-09-20T10:00:02.500Z",
      duration_ms: 2500,
      first_chunk_ms: 400,
      tool_calls: 3,
      stop_reason: "end_turn",
      error: null,
      interrupted: false,
    });
  });

  test("an agent that reports no tokens leaves every token column null", () => {
    const [row] = toObservabilityEvents(turn(), CLAUDE);
    expect(row).toMatchObject({
      input_tokens: null,
      output_tokens: null,
      total_tokens: null,
      cost_amount: null,
    });
  });

  test("carries an error and an interruption", () => {
    const record = turn();
    if (record.kind !== "turn") throw new Error("unreachable");
    record.timing = { ...record.timing, error: "boom", interrupted: true, stopReason: undefined };
    const [row] = toObservabilityEvents(record, CLAUDE);
    expect(row).toMatchObject({ error: "boom", interrupted: true, stop_reason: null });
  });

  test("an unknown connection is kept, under an unknown agent", () => {
    const [row] = toObservabilityEvents(turn(), null);
    expect(row).toMatchObject({
      agent_id: "unknown",
      connection_url: "ws://localhost:3003/message",
    });
  });

  test("keeps agentInfo and the response meta in attributes", () => {
    const [row] = toObservabilityEvents(
      turn({
        agentInfo: { name: "claude-agent-acp", version: "0.79.0" },
        meta: { runs: 2, modelTurns: 5 },
      }),
      CLAUDE,
    );
    expect(row?.attributes).toEqual({
      agentInfo: { name: "claude-agent-acp", version: "0.79.0" },
      meta: { runs: 2, modelTurns: 5 },
    });
  });

  test("has no attributes to keep when there is nothing extra", () => {
    expect(toObservabilityEvents(turn(), CLAUDE)[0]?.attributes).toEqual({});
  });
});

describe("toObservabilityEvents: team turns", () => {
  const members: MemberSpec[] = [
    {
      id: "geo-visibility",
      name: "GEO AI Visibility",
      wsUrl: "ws://localhost:3003/message",
      description: "",
      model: "sonnet",
    },
    { id: "opencode", name: "OpenCode", wsUrl: "ws://localhost:3006/message", description: "" },
  ];
  const tally = (n: number) => ({
    inputTokens: n,
    outputTokens: n * 2,
    thoughtTokens: 0,
    cachedReadTokens: 1,
    totalTokens: n * 3,
  });
  const team = () =>
    turn({
      connectionUrl: "ws://localhost:3008/message",
      usage: { totalTokens: 90, inputTokens: 30, outputTokens: 60 },
      meta: {
        "use-acp/usage": {
          supervisor: tally(5),
          members: { "geo-visibility": tally(10), opencode: tally(20), ghost: tally(1) },
        },
        note: "kept",
      },
    });

  test("expands each member into an agent turn inside the team turn", () => {
    const rows = toObservabilityEvents(team(), { id: "teams", name: "Agents Teams" }, members);
    expect(rows.map((r) => r.kind)).toEqual(["turn", "agent_turn", "agent_turn", "agent_turn"]);

    const geo = rows.find((r) => r.id === "turn-1:geo-visibility");
    expect(geo).toMatchObject({
      parent_id: "turn-1",
      agent_id: "claude",
      model: "sonnet",
      session_id: "sess-1",
      connection_url: "ws://localhost:3003/message",
      // A v1 breakdown has no member session id: the one migration 004 gave stored rows
      context_id: "sess-1:geo-visibility",
      context_parent_id: "sess-1",
      context_kind: "teammate",
      context_label: "GEO AI Visibility",
      harness: "teams",
      included_in_parent: true,
      input_tokens: 10,
      output_tokens: 20,
      total_tokens: 30,
      attributes: { role: "geo-visibility", memberName: "GEO AI Visibility" },
    });
    expect(rows.find((r) => r.id === "turn-1:opencode")).toMatchObject({
      agent_id: "opencode",
      model: null,
    });
  });

  test("a member the team does not know still gets a row, under an unknown agent", () => {
    const ghost = toObservabilityEvents(team(), null, members).find((r) => r.id === "turn-1:ghost");
    expect(ghost).toMatchObject({
      agent_id: "unknown",
      attributes: { role: "ghost", memberName: "ghost" },
    });
  });

  test("the turn keeps its own totals, and the breakdown leaves its meta", () => {
    const [turnRow] = toObservabilityEvents(team(), { id: "teams", name: "Agents Teams" }, members);
    expect(turnRow).toMatchObject({ agent_id: "teams", total_tokens: 90 });
    expect(turnRow?.attributes).toEqual({ meta: { note: "kept" }, supervisor: tally(5) });
  });

  test("ignores a malformed breakdown rather than throwing", () => {
    const rows = toObservabilityEvents(
      turn({
        meta: {
          "use-acp/usage": { members: { a: "nope", b: { inputTokens: "x", totalTokens: -1 } } },
        },
      }),
      CLAUDE,
      members,
    );
    expect(rows.map((r) => r.kind)).toEqual(["turn", "agent_turn"]);
    expect(rows[1]).toMatchObject({ input_tokens: null, total_tokens: null });
  });

  test("a v2 breakdown carries the member's own session, model, effort, window and cost", () => {
    const rows = toObservabilityEvents(
      turn({
        connectionUrl: "ws://localhost:3008/message",
        meta: {
          "use-acp/usage": {
            supervisor: tally(5),
            members: {
              "geo-visibility": {
                ...tally(10),
                cachedWriteTokens: 4,
                sessionId: "member-sess",
                wsUrl: "ws://localhost:3007/message",
                model: "gemini-3.1-pro-high",
                context: { used: 5000, size: 100000 },
                cost: { amount: 0.02, currency: "USD" },
              },
            },
          },
        },
      }),
      { id: "teams", name: "Agents Teams" },
      members,
    );
    expect(rows.map((r) => r.id)).toEqual([
      "turn-1",
      "turn-1:geo-visibility",
      "turn-1:geo-visibility:ctx",
    ]);
    const scope = {
      agent_id: "agy",
      model: "gemini-3.1-pro",
      effort: "high",
      context_id: "member-sess",
      context_parent_id: "sess-1",
      context_kind: "teammate",
      harness: "teams",
      included_in_parent: true,
    };
    expect(rows[1]).toMatchObject({ ...scope, cached_write_tokens: 4, total_tokens: 30 });
    expect(rows[2]).toMatchObject({
      ...scope,
      kind: "context",
      parent_id: null,
      context_used: 5000,
      context_size: 100000,
      cost_amount: 0.02,
      cost_currency: "USD",
      input_tokens: null,
      attributes: { turnId: "turn-1:geo-visibility" },
    });
  });

  test("a member's window without a currency keeps the window and drops the cost", () => {
    const rows = toObservabilityEvents(
      turn({
        meta: {
          "use-acp/usage": {
            members: {
              opencode: { ...tally(1), context: { used: 1, size: 2 }, cost: { amount: 1 } },
            },
          },
        },
      }),
      CLAUDE,
      members,
    );
    expect(rows[2]).toMatchObject({ context_used: 1, cost_amount: null, cost_currency: null });
  });
});

describe("toObservabilityEvents: dimensions", () => {
  test("a direct session's row is its own root context", () => {
    const [row] = toObservabilityEvents(turn({ effort: "medium" }), CLAUDE);
    expect(row).toMatchObject({
      context_id: "sess-1",
      context_parent_id: null,
      context_kind: "session",
      context_label: null,
      harness: "direct",
      vendor: null,
      model: "sonnet",
      effort: "medium",
      included_in_parent: false,
    });
  });

  test("the harness comes from the orchestrating agent", () => {
    const harness = (id: string) => toObservabilityEvents(turn(), { id, name: id })[0]?.harness;
    expect(harness("teams")).toBe("teams");
    expect(harness("software-factory")).toBe("software-factory");
    expect(harness("custom")).toBe("custom");
    expect(harness("codex")).toBe("direct");
  });

  test("an effort folded into the model id is split out", () => {
    const [row] = toObservabilityEvents(turn({ model: "gemini-3.1-pro-high" }), CLAUDE);
    expect(row).toMatchObject({ model: "gemini-3.1-pro", effort: "high" });
  });

  test("an effort the agent reported wins over the model id", () => {
    const [row] = toObservabilityEvents(
      turn({ model: "gemini-3.1-pro-high", effort: "low" }),
      CLAUDE,
    );
    expect(row).toMatchObject({ model: "gemini-3.1-pro-high", effort: "low" });
  });
});

describe("toObservabilityEvents: context", () => {
  test("maps window occupancy and cost", () => {
    const rows = toObservabilityEvents(
      {
        kind: "context",
        id: "ctx-1",
        sessionId: "sess-1" as never,
        connectionUrl: "ws://localhost:3003/message",
        occurredAt: Date.parse("2026-09-20T10:00:00Z"),
        model: null,
        effort: null,
        agentInfo: null,
        turnId: "turn-7",
        usage: {
          used: 1200,
          size: 200000,
          cost: { amount: 0.42, currency: "USD" },
        },
      },
      CLAUDE,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "ctx-1",
      kind: "context",
      context_used: 1200,
      context_size: 200000,
      cost_amount: 0.42,
      cost_currency: "USD",
      input_tokens: null,
      started_at: null,
      context_id: "sess-1",
      attributes: { turnId: "turn-7" },
    });
  });
});
