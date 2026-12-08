import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADWS, type AdwId, remainingPlanned } from "../adw-catalog.ts";
import type { ChangeSet } from "../changes.ts";
import type { NodeGit } from "../git.ts";
import type { QualityResult } from "../quality.ts";
import { envelopeText, initRepo, makeRun, scriptedMember } from "../test-support.ts";
import { ADW_FUNCTIONS } from "./index.ts";
import type { AdwEnv } from "./types.ts";

let dir: string;
let git: NodeGit;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-adws-"));
  git = await initRepo(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Scenario {
  /** One verdict per test/verify phase, the last repeating */
  tests: boolean[];
  /** One verdict per review phase, the last repeating */
  reviews: boolean[];
}

const SCENARIOS: Record<string, Scenario> = {
  "all green": { tests: [true], reviews: [true] },
  "tests always red": { tests: [false], reviews: [true] },
  "tests red once": { tests: [false, true], reviews: [true] },
  "tests red twice": { tests: [false, false, true], reviews: [true] },
  "review always rejects": { tests: [true], reviews: [false] },
  "review rejects once": { tests: [true], reviews: [false, true] },
  "review rejects twice": { tests: [true], reviews: [false, false, true] },
};

function qualityResult(passed: boolean): QualityResult {
  return {
    passed,
    checks: [
      {
        name: "test",
        command: "pnpm run test",
        returncode: passed ? 0 : 1,
        passed,
        skipped: false,
        duration_seconds: 0.1,
        output_artifact: "command.log",
        output_tail: passed ? "" : "AssertionError: expected 1 to be 2",
      },
    ],
    failures: passed ? [] : ["test: `pnpm run test` exited 1\nAssertionError: expected 1 to be 2"],
    artifacts: ["command.log"],
  };
}

const changeSet: ChangeSet = {
  base: { ref: "main", commit: "0".repeat(40), reason: "HEAD is ahead of main" },
  files: ["src/a.ts"],
  untracked: [],
  insertions: 3,
  deletions: 1,
  stat: " src/a.ts | 4 +++-",
  diff_path: "/tmp/changes.diff",
  truncated: false,
};

let fileCounter = 0;
/** An agent reply that also leaves a real file where that agent may write, so commits have work. */
function working(path: string, extra: Record<string, unknown> = {}) {
  return () => {
    const file = path.replace("{n}", String(++fileCounter));
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), `work ${fileCounter}\n`);
    return envelopeText({ status: "success", summary: `wrote ${file}`, ...extra });
  };
}

async function runScenario(adw: AdwId, scenario: Scenario) {
  let reviewIndex = 0;
  const members = {
    planner: scriptedMember("planner", [
      working("specs/plan_{n}.md", { commit_message: "Add spec" }),
    ]),
    builder: scriptedMember("builder", [
      working("src/build_{n}.ts", { commit_message: "Build it" }),
    ]),
    scout: scriptedMember("scout", [envelopeText({ status: "success", findings: [] })]),
    reviewer: scriptedMember("reviewer", [
      () => {
        const approved = scenario.reviews[Math.min(reviewIndex++, scenario.reviews.length - 1)];
        return envelopeText(
          approved
            ? { status: "success", approved: true, findings: [] }
            : { status: "success", approved: false, blocking: ["add the missing test"] },
        );
      },
    ]),
    documenter: scriptedMember("documenter", [
      working("app_docs/doc_{n}.md", { commit_message: "Document it" }),
    ]),
  };
  const { run, recorder } = makeRun({ dir, git, members, adw });
  let testIndex = 0;
  const nextTest = async () =>
    qualityResult(scenario.tests[Math.min(testIndex++, scenario.tests.length - 1)] ?? true);
  const env: AdwEnv = {
    run,
    quality: { runTests: nextTest, runQuality: nextTest },
    changes: { capture: async () => changeSet },
    git: { rev: async () => "a".repeat(40) },
  };
  let error: unknown;
  let result: Awaited<ReturnType<(typeof ADW_FUNCTIONS)[AdwId]>> | undefined;
  try {
    result = await ADW_FUNCTIONS[adw](env, { prompt: "add a /health endpoint" });
  } catch (e) {
    error = e;
  }
  return { names: recorder.phaseNames(), result, error, recorder, members, run };
}

function isOrderedSubsequence(actual: string[], planned: string[]): boolean {
  let i = 0;
  for (const name of actual) {
    while (i < planned.length && planned[i] !== name) i++;
    if (i === planned.length) return false;
    i++;
  }
  return true;
}

// The ADWs written for their own roster (ds_*) have their own suites, with their own agents
describe.each(
  ADWS.filter((adw) => !adw.roster).map((adw) => [adw.id, adw] as const),
)("%s conforms to its catalog plan", (id, adw) => {
  const plannedNames = adw.plannedPhases.map((p) => p.name);

  it("the all-green run is exactly the plan's certain phases", async () => {
    const { names, result, error } = await runScenario(id, SCENARIOS["all green"] as Scenario);
    expect(error).toBeUndefined();
    expect(result?.accepted).toBe(true);
    expect(names).toEqual(adw.plannedPhases.filter((p) => !p.optional).map((p) => p.name));
  });

  // Runs every scenario in turn: seconds of work, past vitest's 5 s default on a loaded machine
  it("every scenario runs an ordered subsequence of the plan, and together they reach all of it", async () => {
    const reached = new Set<string>();
    for (const scenario of Object.values(SCENARIOS)) {
      const { names } = await runScenario(id, scenario);
      expect(isOrderedSubsequence(names, plannedNames), `${names.join(" > ")}`).toBe(true);
      for (const name of names) reached.add(name);
    }
    expect([...reached].sort()).toEqual([...plannedNames].sort());
  }, 30_000);

  it("phase owners and kinds match the plan", async () => {
    const { recorder } = await runScenario(id, SCENARIOS["tests red once"] as Scenario);
    for (const phase of recorder.phases.values()) {
      const planned = adw.plannedPhases.find((p) => p.name === phase.name);
      expect(phase.kind).toBe(planned?.kind);
      if (planned?.kind !== "engineer") expect(phase.owner).toBe(planned?.owner);
    }
  });
});

describe("loop semantics (upstream's)", () => {
  it("build_test: three red suites run fix_3 but never a fourth test, and the run is not accepted", async () => {
    const { names, result } = await runScenario(
      "build_test",
      SCENARIOS["tests always red"] as Scenario,
    );
    expect(names).toEqual([
      "request",
      "build",
      "test_1",
      "fix_1",
      "test_2",
      "fix_2",
      "test_3",
      "fix_3",
    ]);
    expect(result).toEqual({
      accepted: false,
      reason: "the suite still failed after 3 fix attempt(s)",
    });
  });

  it("plan_build_test_quality: the last verify is never followed by a fix", async () => {
    const { names } = await runScenario(
      "plan_build_test_quality",
      SCENARIOS["tests always red"] as Scenario,
    );
    expect(names.slice(-3)).toEqual(["verify_2", "fix_2", "verify_3"]);
  });

  it("simple_sdlc: red tests stop the chain before any code commit, leaving the plan commit", async () => {
    const { names, result } = await runScenario(
      "simple_sdlc",
      SCENARIOS["tests always red"] as Scenario,
    );
    expect(names).not.toContain("commit_build");
    expect(names).toContain("commit_plan");
    expect(result?.accepted).toBe(false);
  });

  it("simple_sdlc: a revision that gets approved is re-tested before its commit", async () => {
    const { names } = await runScenario(
      "simple_sdlc",
      SCENARIOS["review rejects once"] as Scenario,
    );
    expect(names).toEqual([
      "request",
      "plan",
      "commit_plan",
      "build",
      "test_1",
      "review_1",
      "revise_1",
      "review_2",
      "retest",
      "commit_build",
      "changes",
      "document",
      "commit_docs",
    ]);
  });

  it("simple_sdlc commits the plan, the code and the docs separately, in each agent's words", async () => {
    await runScenario("simple_sdlc", SCENARIOS["all green"] as Scenario);
    const log = await git.run(["log", "--format=%s", "-4"]);
    expect(log.stdout.trim().split("\n")).toEqual(["Document it", "Build it", "Add spec", "base"]);
  });

  it("a fix keeps the ORIGINAL prompt and gets the suite's verbatim output as its previous envelope", async () => {
    const { members } = await runScenario("build_test", SCENARIOS["tests red once"] as Scenario);
    const fixPrompt = members.builder.asked[1] ?? "";
    expect(fixPrompt).toContain("add a /health endpoint");
    expect(fixPrompt).toContain('"summary": "tests: 1 of 1 check(s) failed"');
    expect(fixPrompt).toContain("AssertionError: expected 1 to be 2");
  });

  it("a revision gets the review's blocking findings as its previous envelope", async () => {
    const { members } = await runScenario(
      "build_review",
      SCENARIOS["review rejects once"] as Scenario,
    );
    expect(members.builder.asked[1]).toContain('"add the missing test"');
  });

  it("adw_document refuses an empty change set: there is nothing to document", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {}, adw: "document" });
    const env: AdwEnv = {
      run,
      quality: {
        runTests: async () => qualityResult(true),
        runQuality: async () => qualityResult(true),
      },
      changes: { capture: async () => ({ ...changeSet, files: [] }) },
      git: { rev: async () => "a".repeat(40) },
    };
    await expect(ADW_FUNCTIONS.document(env, { prompt: "doc it" })).rejects.toThrow(
      /nothing changed since main/,
    );
    expect(recorder.phases.get("abc12345_02_changes")?.status).toBe("fail");
  });

  it("adw_prompt sends to the --agent it was given", async () => {
    const { run, recorder } = makeRun({
      dir,
      git,
      members: { scout: scriptedMember("scout", [envelopeText({ status: "success" })]) },
      adw: "prompt",
    });
    const env: AdwEnv = {
      run,
      quality: {
        runTests: async () => qualityResult(true),
        runQuality: async () => qualityResult(true),
      },
      changes: { capture: async () => changeSet },
      git: { rev: async () => "a".repeat(40) },
    };
    await ADW_FUNCTIONS.prompt(env, { prompt: "where is auth?", agent: "scout" });
    expect(recorder.phases.get("abc12345_02_prompt")?.owner).toBe("scout");
  });
});

describe("remainingPlanned", () => {
  const sdlc = ADWS.find((a) => a.id === "simple_sdlc")?.plannedPhases ?? [];

  it("before anything ran, is the certain path", () => {
    expect(remainingPlanned(sdlc, []).map((p) => p.name)).toEqual([
      "request",
      "plan",
      "commit_plan",
      "build",
      "test_1",
      "review_1",
      "commit_build",
      "changes",
      "document",
      "commit_docs",
    ]);
  });

  it("a fix makes the next test certain", () => {
    const names = ["request", "plan", "commit_plan", "build", "test_1", "fix_1"];
    expect(
      remainingPlanned(sdlc, names)
        .map((p) => p.name)
        .slice(0, 2),
    ).toEqual(["test_2", "review_1"]);
  });

  it("keeps nothing already run", () => {
    const all = sdlc.map((p) => p.name);
    expect(remainingPlanned(sdlc, all)).toEqual([]);
  });
});
