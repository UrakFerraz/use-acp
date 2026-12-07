import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADWS } from "../adw-catalog.ts";
import { loadConfig } from "../config.ts";
import { CORRUPTION, FaultPlan, parseFaults } from "../faults.ts";
import type { NodeGit } from "../git.ts";
import type { QualityResult } from "../quality.ts";
import { RecoveryExhaustedError } from "../recovery.ts";
import { envelopeText, initRepo, makeRun, scriptedMember } from "../test-support.ts";
import { HELLO_FILE, HELLO_OUTPUT, helloWorld } from "./hello-world.ts";
import type { AdwEnv } from "./types.ts";

let dir: string;
let git: NodeGit;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-hello-"));
  git = await initRepo(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const CONFIG = loadConfig("agy-cheap");
const SPEC = ADWS.find((adw) => adw.id === "hello_world");

/** A builder that writes hello.mjs each turn (printing `says`), and reports it */
function builder(says: (turn: number) => string = () => HELLO_OUTPUT) {
  let turn = 0;
  return scriptedMember("builder", [
    () => {
      turn++;
      writeFileSync(
        join(dir, HELLO_FILE),
        `// turn ${turn}\nconsole.log(${JSON.stringify(says(turn))});\n`,
      );
      return envelopeText({
        status: "success",
        summary: `wrote ${HELLO_FILE}`,
        changed_files: [HELLO_FILE],
      });
    },
  ]);
}

/** A reviewer that blocks the first `blocks` reviews, then approves */
function reviewer(blocks = 0) {
  let n = 0;
  return scriptedMember("reviewer", [
    () =>
      envelopeText(
        ++n <= blocks
          ? {
              status: "success",
              summary: "the greeting lacks a trailing newline check",
              approved: false,
              blocking: ["say why the output is exactly the greeting"],
            }
          : { status: "success", summary: "meets the request", approved: true, findings: [] },
      ),
  ]);
}

/** The workspace's checks, as the agy-cheap roster runs them: the file parses and says hello */
async function checks(): Promise<QualityResult> {
  let text = "";
  try {
    text = readFileSync(join(dir, HELLO_FILE), "utf8");
  } catch {}
  const parses = text !== "" && !text.includes(CORRUPTION.trim());
  const greets = text.includes(`console.log(${JSON.stringify(HELLO_OUTPUT)})`);
  const check = (name: "lint" | "test", passed: boolean) => ({
    name,
    command: name,
    returncode: passed ? 0 : 1,
    passed,
    skipped: false,
    duration_seconds: 0,
    output_artifact: "",
    output_tail: passed ? "" : `${name} failed`,
  });
  const all = [check("lint", parses), check("test", parses && greets)];
  return {
    passed: all.every((c) => c.passed),
    checks: all,
    failures: all.filter((c) => !c.passed).map((c) => `${c.name}: ${c.output_tail}`),
    artifacts: [],
  };
}

async function runHello(
  opts: { faults?: string; blocks?: number; says?: (turn: number) => string } = {},
) {
  const members = {
    builder: builder(opts.says),
    reviewer: reviewer(opts.blocks),
    committer: scriptedMember("committer", [
      envelopeText({ status: "success", commit_message: "feat: say hello" }),
    ]),
  };
  const { run, recorder } = makeRun({
    dir,
    git,
    members,
    adw: "hello_world",
    config: CONFIG,
    faults: opts.faults ? new FaultPlan(parseFaults(opts.faults)) : undefined,
  });
  const env: AdwEnv = {
    run,
    quality: { runTests: checks, runQuality: checks },
    changes: {
      capture: async () => {
        throw new Error("hello_world captures no change set");
      },
    },
    git: { rev: async () => "a".repeat(40) },
  };
  let error: unknown;
  let accepted = false;
  try {
    accepted = (await helloWorld(env, { prompt: "write hello.mjs that prints Hello, world!" }))
      .accepted;
  } catch (e) {
    error = e;
  }
  const status = run.finish(accepted, error instanceof Error ? error.message : "");
  const subject = (await git.run(["log", "-1", "--format=%s"])).stdout.trim();
  return { names: recorder.phaseNames(), status, error, recorder, members, subject, run };
}

describe("hello_world", () => {
  it("is in the catalog, on its own cheap roster, and the only ADW taking --fault", () => {
    expect(SPEC?.roster).toBe("agy-cheap");
    expect(ADWS.filter((adw) => adw.acceptsFaults).map((adw) => adw.id)).toEqual(["hello_world"]);
    for (const agent of CONFIG.agents) {
      expect(agent.coding_agent, agent.name).toBe("agy");
      expect(agent.model, agent.name).toBe("Gemini 4 Hydrogen (Low)");
    }
  });

  it("a clean run: build, checks, review, smoke, one commit", async () => {
    const { names, status, subject } = await runHello();
    expect(names).toEqual([
      "request",
      "preflight",
      "build",
      "verify_1",
      "review_1",
      "smoke",
      "commit_message",
      "commit",
    ]);
    expect(status).toBe("success");
    expect(subject).toBe("feat: say hello");
  });

  it("smoke:throw -- the failed smoke goes back to the builder and the round runs again", async () => {
    const { names, status, run } = await runHello({ faults: "smoke:throw" });
    expect(names).toEqual([
      "request",
      "preflight",
      "build",
      "verify_1",
      "review_1",
      "smoke",
      "repair_1",
      "verify_1_retry_1",
      "review_1_retry_1",
      "smoke_retry_1",
      "commit_message",
      "commit",
    ]);
    expect(status).toBe("success");
    expect(run.phases.find((p) => p.params.name === "smoke")?.outcome).toBe("recovered");
  });

  it("verify:corrupt -- the checks catch the broken file and the fix loop repairs it", async () => {
    const { names, status, recorder } = await runHello({ faults: "verify:corrupt" });
    expect(names.slice(2, 6)).toEqual(["build", "verify_1", "fix_1", "verify_2"]);
    expect(status).toBe("success");
    expect(recorder.events.find((e) => e.name === "fault_injected")?.payload).toMatchObject({
      kind: "corrupt",
      file: HELLO_FILE,
    });
  });

  it("revise:agent_fail -- a builder that fails a revision gets a repair round", async () => {
    const { names, status } = await runHello({ faults: "revise:agent_fail", blocks: 1 });
    expect(names).toEqual([
      "request",
      "preflight",
      "build",
      "verify_1",
      "review_1",
      "revise_1",
      "repair_1",
      "verify_1_retry_1",
      "review_1_retry_1",
      "smoke_retry_1",
      "commit_message",
      "commit",
    ]);
    expect(status).toBe("success");
  });

  it("review:reject,revise:agent_fail -- forces the revise path, then repairs its failure", async () => {
    const { names, status } = await runHello({ faults: "review:reject,revise:agent_fail" });
    expect(names.slice(4, 10)).toEqual([
      "review_1",
      "revise_1",
      "repair_1",
      "verify_1_retry_1",
      "review_1_retry_1",
      "smoke_retry_1",
    ]);
    expect(status).toBe("success");
  });

  it("build:agent_fail -- even the first build recovers, through a repair", async () => {
    const { names, status } = await runHello({ faults: "build:agent_fail" });
    expect(names.slice(2, 5)).toEqual(["build", "repair_1", "verify_1_retry_1"]);
    expect(status).toBe("success");
  });

  it("every fault at once still ends green in one run", async () => {
    const { status, recorder, subject } = await runHello({
      faults: "build:agent_fail,verify:corrupt,smoke:throw",
    });
    expect(status).toBe("success");
    expect(recorder.events.filter((e) => e.name === "fault_injected")).toHaveLength(3);
    expect(subject).toBe("feat: say hello");
  });

  it("a failure no repair fixes ends the run after the rounds run out, with its reason", async () => {
    // the builder always writes the wrong greeting: the checks catch it every round
    const { status, error, names } = await runHello({ says: () => "Hello, wrold!" });
    expect(error).toBeInstanceOf(RecoveryExhaustedError);
    expect(String(error)).toContain("the checks still fail");
    expect(status).toBe("fail");
    expect(names).not.toContain("commit");
  });
});
