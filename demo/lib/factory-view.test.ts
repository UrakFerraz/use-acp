import { describe, expect, it } from "vitest";
import type {
  FactoryAgentSession,
  FactoryEnvelope,
  FactoryEvent,
  FactoryGateResult,
  FactoryPhase,
  FactoryRun,
} from "../../backend/src/contract.ts";
import {
  eventsByPhase,
  gatesByPhase,
  isStale,
  lanesFor,
  latestEnvelope,
  phaseBlocks,
  runTitle,
  statusTone,
} from "./factory-view.js";

function agent(role: string): FactoryAgentSession {
  return {
    id: `agent_${role}`,
    adwId: "adw_1",
    role,
    agentId: "claude",
    wsUrl: null,
    model: null,
    effort: null,
    acpSessionId: null,
    status: "active",
    startedAt: null,
    endedAt: null,
    rev: 0,
    archived: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
    attributes: {},
  };
}

function phase(overrides: Partial<FactoryPhase> = {}): FactoryPhase {
  return {
    id: "adw_1_00_plan",
    adwId: "adw_1",
    seq: 0,
    name: "plan",
    kind: "plan",
    status: "success",
    description: null,
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:01:00.000Z",
    accepted: true,
    reason: null,
    rev: 0,
    archived: false,
    updatedAt: "2026-01-01T00:01:00.000Z",
    attributes: {},
    ...overrides,
  };
}

function run(overrides: Partial<FactoryRun> = {}): FactoryRun {
  return {
    adwId: "adw_1",
    adw: "plan_build",
    rosterId: "claude-only",
    status: "running",
    acpSessionId: "s1",
    workspace: "/repo",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: null,
    reason: null,
    rev: 0,
    archived: false,
    updatedAt: "2026-01-01T00:05:00.000Z",
    attributes: {},
    ...overrides,
  };
}

describe("lanesFor", () => {
  it("puts the engineer lane first and the code lanes last", () => {
    const lanes = lanesFor({ agents: [agent("planner"), agent("builder")] });
    expect(lanes.map((l) => l.id)).toEqual([
      "engineer",
      "role:planner",
      "role:builder",
      "git",
      "quality",
    ]);
  });

  it("dedupes roles and colors them", () => {
    const lanes = lanesFor({ agents: [agent("planner"), agent("planner")] });
    expect(lanes.filter((l) => l.role === "planner")).toHaveLength(1);
    expect(lanes.find((l) => l.role === "planner")?.color).toBe("#8b5cf6");
  });

  it("falls back to a default color for an unknown role", () => {
    const lanes = lanesFor({ agents: [agent("mystery")] });
    expect(lanes.find((l) => l.role === "mystery")?.color).toBeDefined();
  });

  it("has no role lanes for a run with no agent sessions", () => {
    const lanes = lanesFor({ agents: [] });
    expect(lanes.map((l) => l.id)).toEqual(["engineer", "git", "quality"]);
  });
});

describe("phaseBlocks", () => {
  const runStart = "2026-01-01T00:00:00.000Z";

  it("positions a finished phase within the run's span", () => {
    const phases = [
      phase({
        startedAt: "2026-01-01T00:00:00.000Z",
        endedAt: "2026-01-01T00:05:00.000Z",
      }),
      phase({
        id: "adw_1_01_build",
        startedAt: "2026-01-01T00:05:00.000Z",
        endedAt: "2026-01-01T00:10:00.000Z",
      }),
    ];
    const nowMs = Date.parse("2026-01-01T00:10:00.000Z");
    const [first, second] = phaseBlocks(phases, runStart, nowMs);

    expect(first?.offsetPct).toBe(0);
    expect(first?.widthPct).toBeCloseTo(50);
    expect(second?.offsetPct).toBeCloseTo(50);
    expect(second?.widthPct).toBeCloseTo(50);
  });

  it("grows a running phase's block up to now", () => {
    const phases = [phase({ status: "running", startedAt: runStart, endedAt: null })];
    const nowMs = Date.parse("2026-01-01T00:02:00.000Z");
    const [block] = phaseBlocks(phases, runStart, nowMs);
    expect(block?.widthPct).toBeCloseTo(100);
  });

  it("gives a pending phase (no startedAt) zero width", () => {
    const phases = [phase({ status: "pending", startedAt: null, endedAt: null })];
    const nowMs = Date.parse("2026-01-01T00:10:00.000Z");
    const [block] = phaseBlocks(phases, runStart, nowMs);
    expect(block?.widthPct).toBe(0);
  });

  it("never returns a zero-width block for a phase that did run, how ever brief", () => {
    const phases = [phase({ startedAt: runStart, endedAt: runStart })];
    const [block] = phaseBlocks(phases, runStart, Date.parse(runStart) + 1000);
    expect(block?.widthPct).toBeGreaterThan(0);
  });
});

describe("gatesByPhase", () => {
  function gate(phaseId: string, attempt: number, passed: boolean): FactoryGateResult {
    return {
      id: `gate_${phaseId}_${attempt}`,
      adwId: "adw_1",
      phaseId,
      attempt,
      passed,
      checks: [],
      rev: 0,
      archived: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
  }

  it("groups by phase and sorts each group by attempt", () => {
    const map = gatesByPhase([gate("p1", 2, true), gate("p1", 1, false), gate("p2", 1, true)]);
    expect(map.get("p1")?.map((g) => g.attempt)).toEqual([1, 2]);
    expect(map.get("p2")?.map((g) => g.attempt)).toEqual([1]);
  });
});

describe("latestEnvelope", () => {
  function envelope(phaseId: string, attempt: number): FactoryEnvelope {
    return {
      id: `env_${phaseId}_${attempt}`,
      adwId: "adw_1",
      phaseId,
      role: "planner",
      attempt,
      valid: true,
      raw: null,
      data: {},
      errors: null,
      rev: 0,
      archived: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
  }

  it("picks the highest attempt for the phase", () => {
    const envelopes = [envelope("p1", 1), envelope("p1", 2), envelope("p2", 1)];
    expect(latestEnvelope(envelopes, "p1")?.attempt).toBe(2);
  });

  it("returns undefined when the phase has no envelope", () => {
    expect(latestEnvelope([], "p1")).toBeUndefined();
  });
});

describe("eventsByPhase", () => {
  function event(cursor: number, phaseId: string | null): FactoryEvent {
    return {
      id: `evt_${cursor}`,
      cursor,
      adwId: "adw_1",
      phaseId,
      type: "log",
      occurredAt: "2026-01-01T00:00:00.000Z",
      receivedAt: "2026-01-01T00:00:00.000Z",
      role: null,
      message: null,
      payload: {},
    };
  }

  it("groups run-level events under the empty key, each list oldest first", () => {
    const map = eventsByPhase([event(3, "p1"), event(1, null), event(2, "p1")]);
    expect(map.get("p1")?.map((e) => e.cursor)).toEqual([2, 3]);
    expect(map.get("")?.map((e) => e.cursor)).toEqual([1]);
  });
});

describe("runTitle", () => {
  it("uses the request text when present", () => {
    expect(runTitle(run({ attributes: { request: "add a health check" } }))).toBe(
      "add a health check",
    );
  });

  it("truncates a long request", () => {
    const long = "x".repeat(200);
    expect(runTitle(run({ attributes: { request: long } })).length).toBeLessThanOrEqual(80);
  });

  it("falls back to the adw name and id when there is no request", () => {
    expect(runTitle(run({ attributes: {} }))).toBe("plan_build · adw_1");
  });
});

describe("statusTone", () => {
  it("maps every run/phase status to a semantic tone", () => {
    expect(statusTone("success")).toBe("success");
    expect(statusTone("running")).toBe("warning");
    expect(statusTone("failed")).toBe("danger");
    expect(statusTone("cancelled")).toBe("danger");
    expect(statusTone("pending")).toBe("neutral");
    expect(statusTone("skipped")).toBe("neutral");
  });
});

describe("isStale", () => {
  it("is stale only when running and not updated in over 10 minutes", () => {
    const nowMs = Date.parse("2026-01-01T00:20:00.000Z");
    expect(isStale(run({ status: "running", updatedAt: "2026-01-01T00:05:00.000Z" }), nowMs)).toBe(
      true,
    );
    expect(isStale(run({ status: "running", updatedAt: "2026-01-01T00:15:00.000Z" }), nowMs)).toBe(
      false,
    );
    expect(isStale(run({ status: "success", updatedAt: "2026-01-01T00:00:00.000Z" }), nowMs)).toBe(
      false,
    );
  });
});
