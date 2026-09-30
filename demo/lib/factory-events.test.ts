import { describe, expect, it } from "vitest";
import type { FactoryEvent } from "../../backend/src/contract.ts";
import { argsSummary, eventDuration, eventLabel, payloadOk } from "./factory-events.js";

const event = (overrides: Partial<FactoryEvent>): FactoryEvent => ({
  eventId: "e",
  cursor: 1,
  adwId: "a",
  phaseId: "p",
  parentId: null,
  type: "log",
  name: null,
  payload: {},
  tokens: null,
  startedAt: "2026-09-20T10:00:00.000Z",
  endedAt: null,
  ...overrides,
});

describe("factory-events", () => {
  it("summarizes args by the most telling key first", () => {
    expect(argsSummary({ description: "d", command: "pnpm  test\n--run" })).toBe("pnpm test --run");
    expect(argsSummary({ file_path: "src/a.ts" })).toBe("src/a.ts");
    expect(argsSummary({ other: 1 })).toBe("");
    expect(argsSummary("x".repeat(300))).toHaveLength(160);
  });

  it("labels a tool call with its args unless its title already says them", () => {
    expect(
      eventLabel(
        event({ type: "tool_call", name: "Terminal", payload: { args: { command: "ls" } } }),
      ),
    ).toBe("Terminal: ls");
    expect(
      eventLabel(
        event({
          type: "tool_call",
          name: "Read src/a.ts",
          payload: { args: { path: "src/a.ts" } },
        }),
      ),
    ).toBe("Read src/a.ts");
  });

  it("labels gates, logs and errors", () => {
    expect(
      eventLabel(
        event({
          type: "gate_fail",
          name: "artifacts_exist",
          payload: { attempt: 1, violations: ["x"] },
        }),
      ),
    ).toBe("artifacts_exist · 1 violation(s) · attempt 1");
    expect(
      eventLabel(
        event({
          type: "log",
          name: "test_1",
          payload: { passed: false, checks: "0/1", nested: {} },
        }),
      ),
    ).toBe("test_1 passed=false checks=0/1");
    expect(
      eventLabel(event({ type: "error", name: "permission_breach", payload: { error: "boom" } })),
    ).toBe("permission_breach: boom");
  });

  it("reads outcome and duration", () => {
    expect(payloadOk(event({ payload: { ok: false } }))).toBe(false);
    expect(payloadOk(event({}))).toBe(true);
    expect(eventDuration(event({ payload: { duration_ms: 42 } }))).toBe(42);
    expect(eventDuration(event({ endedAt: "2026-09-20T10:00:01.500Z" }))).toBe(1500);
    expect(eventDuration(event({}))).toBeNull();
  });
});
