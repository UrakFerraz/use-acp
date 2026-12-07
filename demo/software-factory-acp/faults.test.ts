import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseAdwCommand } from "./adw-catalog.ts";
import { GenericOutput } from "./data-types.ts";
import { RecoverableError } from "./errors.ts";
import { CORRUPTION, FaultPlan, FaultSpecError, parseFaults, phaseOfStage } from "./faults.ts";
import type { NodeGit } from "./git.ts";
import { recover } from "./recovery.ts";
import { envelopeText, initRepo, makeRun, scriptedMember } from "./test-support.ts";

let dir: string;
let git: NodeGit;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-faults-"));
  git = await initRepo(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const smoke = (name = "smoke") =>
  ({ name, kind: "code", owner: "quality", description: "Run the result" }) as const;

describe("parseFaults", () => {
  it("reads stage:kind pairs, a bare stage meaning throw", () => {
    expect(parseFaults("smoke:throw, verify:corrupt,revise")).toEqual([
      { stage: "smoke", kind: "throw" },
      { stage: "verify", kind: "corrupt" },
      { stage: "revise", kind: "throw" },
    ]);
  });
  it("refuses an unknown kind or a missing stage", () => {
    expect(() => parseFaults("smoke:explode")).toThrow(FaultSpecError);
    expect(() => parseFaults(":throw")).toThrow(FaultSpecError);
  });
  it("comes in through the ADW command's --fault flag", () => {
    expect(parseAdwCommand("/build --fault smoke:throw,verify:corrupt say hello")).toMatchObject({
      adwId: "build",
      fault: "smoke:throw,verify:corrupt",
      prompt: "say hello",
    });
  });
});

describe("FaultPlan", () => {
  it("matches a stage, its numbered rounds and their repair-round runs", () => {
    expect(phaseOfStage("verify", "verify")).toBe(true);
    expect(phaseOfStage("verify_2", "verify")).toBe(true);
    expect(phaseOfStage("smoke_retry_1", "smoke")).toBe(true);
    expect(phaseOfStage("verify_1_retry_2", "verify")).toBe(true);
    expect(phaseOfStage("repair_1", "smoke")).toBe(false);
    expect(phaseOfStage("verifyx", "verify")).toBe(false);
  });
  it("hands each fault out once", () => {
    const plan = new FaultPlan(parseFaults("verify:corrupt"));
    expect(plan.take("build")).toBeUndefined();
    expect(plan.take("verify_1")).toEqual({ stage: "verify", kind: "corrupt" });
    expect(plan.take("verify_2")).toBeUndefined();
    expect(plan.pending).toEqual([]);
  });
});

describe("faults in a run", () => {
  it("throw: the stage fails once as recoverable, and recover() heals it", async () => {
    const { run, recorder } = makeRun({
      dir,
      git,
      members: {},
      faults: new FaultPlan(parseFaults("smoke:throw")),
    });
    const first = run.phase(smoke(), async () => "never runs");
    await expect(first).rejects.toBeInstanceOf(RecoverableError);
    await expect(first).rejects.toThrow("injected fault: smoke failed on purpose");
    expect(recorder.events.some((e) => e.name === "fault_injected")).toBe(true);
    // the same stage again runs clean: the fault was spent
    await expect(run.phase(smoke("smoke_retry_1"), async () => "ok")).resolves.toBe("ok");
  });

  it("throw inside recover(): repair runs, the retry passes, the run is green", async () => {
    const { run, recorder } = makeRun({
      dir,
      git,
      members: {},
      faults: new FaultPlan(parseFaults("smoke:throw")),
    });
    const repaired: string[] = [];
    await recover(run, {
      stage: "smoke",
      attempt: (round) =>
        run.phase(smoke(round === 0 ? "smoke" : `smoke_retry_${round}`), async () => "ok"),
      repair: (failure, round) =>
        run.phase(smoke(`repair_${round}`), async () => {
          repaired.push(failure);
        }),
    });
    expect(recorder.phaseNames()).toEqual(["smoke", "repair_1", "smoke_retry_1"]);
    expect(repaired[0]).toContain("injected fault");
    expect(run.finish(true)).toBe("success");
  });

  it("corrupt: breaks a file the run wrote before the stage runs", async () => {
    writeFileSync(join(dir, "hello.mjs"), 'console.log("Hello, world!");\n');
    const { run, recorder } = makeRun({
      dir,
      git,
      members: {},
      faults: new FaultPlan(parseFaults("verify:corrupt")),
    });
    run.recordTouched(["hello.mjs"]);
    let seen = "";
    await run.phase(smoke("verify_1"), async () => {
      seen = readFileSync(join(dir, "hello.mjs"), "utf8");
    });
    expect(seen.endsWith(CORRUPTION)).toBe(true);
    const event = recorder.events.find((e) => e.name === "fault_injected");
    expect(event?.payload).toMatchObject({ kind: "corrupt", file: "hello.mjs" });
  });

  it("agent_fail: the agent answers, then the phase fails as if it reported fail", async () => {
    const builder = scriptedMember("builder", [
      envelopeText({ status: "success", summary: "did it" }),
    ]);
    const { run } = makeRun({
      dir,
      git,
      members: { builder },
      faults: new FaultPlan(parseFaults("revise:agent_fail")),
    });
    const phase = {
      name: "revise_1",
      kind: "agent",
      owner: "builder",
      description: "Fix",
    } as const;
    const failing = run.phase(phase, (ph) => ph.call({ output: GenericOutput, prompt: "p" }));
    await expect(failing).rejects.toThrow('builder reported status="fail": injected fault');
    expect(builder.asked).toHaveLength(1);
  });
});
