import { describe, expect, it } from "vitest";
import type {
  FactoryEvent,
  FactoryPhase,
  FactoryRunSummary,
} from "../../../backend/src/contract.ts";
import { runCommits, runProgress } from "./progress.js";

function phase(
  seq: number,
  name: string,
  status: FactoryPhase["status"],
  extra: Partial<FactoryPhase> = {},
): FactoryPhase {
  return {
    phaseId: `r_${seq}_${name}`,
    adwId: "r",
    seq,
    name,
    kind: "agent",
    owner: null,
    description: null,
    status,
    attempt: 1,
    retries: 0,
    error: null,
    startedAt: null,
    endedAt: null,
    ...extra,
  };
}

function run(status: FactoryRunSummary["status"], phases: FactoryPhase[]): FactoryRunSummary {
  return { adwId: "r", adwName: "adw_plan_build_test", status, phases } as FactoryRunSummary;
}

describe("runProgress", () => {
  it("counts ended stages against everything still certain to run", () => {
    // plan_build_test: request, plan, build, test_1, (fix/test optional), commit
    const progress = runProgress(
      run("running", [
        phase(1, "request", "success", { kind: "engineer" }),
        phase(2, "plan", "success", { owner: "planner" }),
        phase(3, "build", "running", { owner: "builder" }),
      ]),
    );
    expect(progress).toMatchObject({ done: 2, total: 5, percent: 40, current: "build (builder)" });
  });

  it("is full once the run succeeds, even with optional stages skipped", () => {
    const progress = runProgress(
      run("success", [
        phase(1, "request", "success"),
        phase(2, "plan", "success"),
        phase(3, "build", "success"),
        phase(4, "test_1", "success", { kind: "code" }),
        phase(5, "commit", "success", { kind: "code" }),
      ]),
    );
    expect(progress).toMatchObject({ done: 5, total: 5, percent: 100, current: null });
  });

  it("names the stage that failed and stops counting what never ran", () => {
    const progress = runProgress(
      run("fail", [phase(1, "request", "success"), phase(2, "plan", "fail", { owner: "planner" })]),
    );
    expect(progress).toMatchObject({ done: 2, total: 2, failed: "plan (planner)" });
  });

  it("copes with a run the catalog doesn't know", () => {
    const progress = runProgress({ ...run("running", []), adwName: "adw_gone" });
    expect(progress).toMatchObject({ done: 0, total: 1, percent: 0 });
  });
});

describe("runCommits", () => {
  it("picks the commits out of the run's log events", () => {
    const events = [
      { type: "log", payload: { paths: ["math.js"] } },
      { type: "log", payload: { sha: "9dcef5b", message: "Add subtract function and test" } },
      { type: "phase_end", payload: { sha: "nope" } },
    ] as unknown as FactoryEvent[];
    expect(runCommits(events)).toEqual([
      { sha: "9dcef5b", message: "Add subtract function and test" },
    ]);
  });
});
