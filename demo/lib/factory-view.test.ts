import { describe, expect, it } from "vitest";
import type { FactoryEvent, FactoryGateResult } from "../../backend/src/contract.ts";
import {
  adwIdOf,
  eventsByPhase,
  gatesByPhase,
  isStale,
  runDurationMs,
  runTitle,
  statusTone,
} from "./factory-view.js";

const event = (cursor: number, phaseId: string | null): FactoryEvent => ({
  eventId: `e${cursor}`,
  cursor,
  adwId: "a",
  phaseId,
  parentId: null,
  type: "log",
  name: null,
  payload: {},
  tokens: null,
  startedAt: "2026-09-20T10:00:00.000Z",
  endedAt: null,
});

const gate = (attempt: number, name: string): FactoryGateResult => ({
  id: `p:${name}:${attempt}`,
  adwId: "a",
  phaseId: "p",
  attempt,
  gate: name,
  passed: true,
  violations: [],
  checks: [],
  createdAt: "2026-09-20T10:00:00.000Z",
});

describe("factory-view helpers", () => {
  it("statusTone maps run and phase statuses", () => {
    expect(statusTone("success")).toBe("success");
    expect(statusTone("running")).toBe("warning");
    expect(statusTone("fail")).toBe("danger");
    expect(statusTone("cancelled")).toBe("danger");
    expect(statusTone("queued")).toBe("neutral");
  });

  it("groups events per phase in cursor order, run-level ones under ''", () => {
    const grouped = eventsByPhase([event(3, "p"), event(1, "p"), event(2, null)]);
    expect(grouped.get("p")?.map((e) => e.cursor)).toEqual([1, 3]);
    expect(grouped.get("")?.map((e) => e.cursor)).toEqual([2]);
  });

  it("orders gates by attempt, then gate", () => {
    const grouped = gatesByPhase([gate(2, "a"), gate(1, "b"), gate(1, "a")]);
    expect(grouped.get("p")?.map((g) => g.id)).toEqual(["p:a:1", "p:b:1", "p:a:2"]);
  });

  it("titles a run by its request, else ADW and id", () => {
    expect(
      runTitle({ request: "  add a\n/health  endpoint ", adwName: "adw_build", adwId: "x" }),
    ).toBe("add a /health endpoint");
    expect(runTitle({ request: null, adwName: "adw_build", adwId: "x" })).toBe("adw_build · x");
  });

  it("reads the catalog id off a script name, the last one for a chained run", () => {
    expect(adwIdOf("adw_plan_build_test")).toBe("plan_build_test");
    expect(adwIdOf("adw_plan + adw_build")).toBe("build");
    expect(adwIdOf(null)).toBeNull();
  });

  it("calls a quiet running run stale after ten minutes", () => {
    const now = Date.parse("2026-09-20T10:20:00.000Z");
    expect(isStale({ status: "running", updatedAt: "2026-09-20T10:05:00.000Z" }, now)).toBe(true);
    expect(isStale({ status: "running", updatedAt: "2026-09-20T10:15:00.000Z" }, now)).toBe(false);
    expect(isStale({ status: "success", updatedAt: "2026-09-20T09:00:00.000Z" }, now)).toBe(false);
  });

  it("runs to now only while running", () => {
    const now = Date.parse("2026-09-20T10:01:00.000Z");
    const startedAt = "2026-09-20T10:00:00.000Z";
    expect(runDurationMs({ status: "running", startedAt, endedAt: null }, now)).toBe(60_000);
    expect(
      runDurationMs({ status: "fail", startedAt, endedAt: "2026-09-20T10:00:30.000Z" }, now),
    ).toBe(30_000);
  });
});
