import { describe, expect, it, vi } from "vitest";
import type { ObservabilityEventRow } from "../lib/observability-events.ts";
import type { ObservabilityReporter } from "../lib/observability-reporter.ts";
import {
  createFactoryObservability,
  type FactorySend,
  factoryRows,
  observabilityEndpoint,
} from "./observability.ts";

const send = (overrides: Partial<FactorySend> = {}): FactorySend => ({
  adwId: "abc12345",
  phaseId: "abc12345_02_plan",
  n: 1,
  attempt: 0,
  acpSessionId: "chat-1",
  agent: {
    name: "planner",
    coding_agent: "claude",
    model: "opus",
    thinking: "high",
    purpose: "Plan the work",
  },
  member: { sessionId: "member-1" },
  reply: {
    usage: {
      inputTokens: 100,
      outputTokens: 20,
      thoughtTokens: 5,
      cachedReadTokens: 800,
      cachedWriteTokens: 40,
      totalTokens: 965,
    },
    durationMs: 1500,
    toolCalls: ["Read", "Grep"],
    stopReason: "end_turn",
  },
  endedAt: new Date("2026-09-30T12:00:01.500Z"),
  ...overrides,
});

describe("factoryRows", () => {
  it("records a send as an agent turn in the agent's own window, under the chat session", () => {
    const [row, ...rest] = factoryRows(send());
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      id: "abc12345:abc12345_02_plan:planner:1",
      kind: "agent_turn",
      occurred_at: "2026-09-30T12:00:01.500Z",
      parent_id: null,
      session_id: "chat-1",
      agent_id: "claude",
      model: "opus",
      effort: "high",
      vendor: null,
      context_id: "member-1",
      context_parent_id: "chat-1",
      context_kind: "factory_agent",
      context_label: "planner",
      harness: "software-factory",
      included_in_parent: false,
      input_tokens: 100,
      output_tokens: 20,
      thought_tokens: 5,
      cached_read_tokens: 800,
      cached_write_tokens: 40,
      total_tokens: 965,
      started_at: "2026-09-30T12:00:00.000Z",
      ended_at: "2026-09-30T12:00:01.500Z",
      duration_ms: 1500,
      tool_calls: 2,
      stop_reason: "end_turn",
      attributes: {
        adwId: "abc12345",
        phaseId: "abc12345_02_plan",
        attempt: 0,
        purpose: "Plan the work",
      },
    });
  });

  it("adds a snapshot of the window, with the session's running cost, when the agent sent one", () => {
    const rows = factoryRows(
      send({
        member: {
          sessionId: "member-1",
          lastContext: { used: 9000, size: 200000 },
          lastCost: 0.42,
          lastCostCurrency: "EUR",
        },
      }),
    );
    expect(rows.map((r) => r.kind)).toEqual(["agent_turn", "context"]);
    expect(rows[1]).toMatchObject({
      id: "abc12345:abc12345_02_plan:planner:1:ctx",
      context_id: "member-1",
      context_kind: "factory_agent",
      included_in_parent: false,
      context_used: 9000,
      context_size: 200000,
      cost_amount: 0.42,
      cost_currency: "EUR",
      input_tokens: null,
      attributes: { turnId: "abc12345:abc12345_02_plan:planner:1" },
    });
  });

  it("a cost without a currency is taken as USD; no cost stays null", () => {
    const window = { used: 1, size: 2 };
    const usd = factoryRows(send({ member: { lastContext: window, lastCost: 0.1 } }))[1];
    expect(usd).toMatchObject({ cost_amount: 0.1, cost_currency: "USD" });
    const none = factoryRows(send({ member: { lastContext: window } }))[1];
    expect(none).toMatchObject({ cost_amount: null, cost_currency: null });
  });

  it("falls back to ids of its own when there is no chat or member session", () => {
    const [row] = factoryRows(send({ acpSessionId: undefined, member: {} }));
    expect(row).toMatchObject({
      session_id: "factory:abc12345",
      context_id: "abc12345:planner",
      context_parent_id: "factory:abc12345",
    });
  });

  it("prefers what the agent says it runs on; thinking off is no effort", () => {
    const running = factoryRows(
      send({ member: { running: { model: "claude-opus-4", effort: "medium" } } }),
    )[0];
    expect(running).toMatchObject({ model: "claude-opus-4", effort: "medium" });
    const off = factoryRows(
      send({ agent: { ...send().agent, model: null, thinking: "off" }, member: {} }),
    )[0];
    expect(off).toMatchObject({ model: null, effort: null });
  });

  it("an agent that reports no tokens leaves them null, not zero", () => {
    const [row] = factoryRows(send({ reply: { ...send().reply, usage: undefined } }));
    expect(row).toMatchObject({ input_tokens: null, total_tokens: null, duration_ms: 1500 });
  });
});

describe("observabilityEndpoint", () => {
  it("swaps the tracer's ingest path for the events route", () => {
    expect(observabilityEndpoint("http://127.0.0.1:3010/api/factory/ingest", {})).toBe(
      "http://127.0.0.1:3010/api/observability/events",
    );
  });

  it("FACTORY_OBSERVABILITY_URL wins", () => {
    expect(
      observabilityEndpoint("http://x/api/factory/ingest", {
        FACTORY_OBSERVABILITY_URL: "http://y/events",
      }),
    ).toBe("http://y/events");
  });

  it("a tracer URL on another path keeps its origin", () => {
    expect(observabilityEndpoint("http://host:9/ingest", {})).toBe(
      "http://host:9/api/observability/events",
    );
  });
});

describe("createFactoryObservability", () => {
  function fakeReporter(flush: () => Promise<void> = async () => {}) {
    const pushed: ObservabilityEventRow[] = [];
    const reporter: ObservabilityReporter = {
      push: (rows) => pushed.push(...rows),
      flush: vi.fn(flush),
      pending: () => pushed,
      subscribe: () => () => {},
      subscribePending: () => () => {},
      dispose: vi.fn(),
    };
    return { reporter, pushed };
  }

  it("pushes a send's rows and flushes them on close", async () => {
    const { reporter, pushed } = fakeReporter();
    const observability = createFactoryObservability({ reporter });
    observability.agentSend(send());
    expect(pushed).toHaveLength(1);
    await observability.close();
    expect(reporter.flush).toHaveBeenCalled();
    expect(reporter.dispose).toHaveBeenCalled();
  });

  it("close never waits past its deadline on a backend that does not answer", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { reporter } = fakeReporter(() => new Promise(() => {}));
    const observability = createFactoryObservability({ reporter });
    observability.agentSend(send());
    await observability.close(10);
    expect(reporter.dispose).toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("dropping 1 rows"));
    error.mockRestore();
  });

  it("a send that cannot be recorded is logged, never thrown into the run", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { reporter } = fakeReporter();
    reporter.push = () => {
      throw new Error("boom");
    };
    const observability = createFactoryObservability({ reporter });
    expect(() => observability.agentSend(send())).not.toThrow();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("boom"));
    error.mockRestore();
  });
});
