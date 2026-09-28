import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RoleName } from "../adw-catalog.ts";
import { NodeGit } from "../git.ts";
import type { MemberLike, MemberLikeReply } from "../member-pool.ts";
import { MemberPool } from "../member-pool.ts";
import type { RoleSpec, RosterSpec } from "../roster.ts";
import { Run } from "../runner.ts";
import { createTracer } from "../tracer.ts";
import { build } from "./build.ts";
import { plan } from "./plan.ts";
import { planBuild } from "./plan-build.ts";
import { MAX_FIX_LOOPS, planBuildTest } from "./plan-build-test.ts";
import { prompt } from "./prompt.ts";
import { scout } from "./scout.ts";
import { simpleSdlc } from "./simple-sdlc.ts";

let dir: string;
let originalCwd: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "factory-adws-"));
  originalCwd = process.cwd();
  process.env.FACTORY_TEST_CMD = "true"; // green by default; a test overrides this to fail
});

afterEach(() => {
  process.chdir(originalCwd);
  rmSync(dir, { recursive: true, force: true });
  delete process.env.FACTORY_TEST_CMD;
});

async function initRepo(): Promise<NodeGit> {
  const git = new NodeGit(dir);
  await git.run(["init", "-q", "-b", "main"]);
  await git.run(["config", "user.email", "test@example.com"]);
  await git.run(["config", "user.name", "Test"]);
  writeFileSync(join(dir, "base.txt"), "base\n");
  await git.run(["add", "--", "base.txt"]);
  await git.run(["commit", "-q", "-m", "base"]);
  process.chdir(dir);
  return git;
}

function role(r: RoleName): RoleSpec {
  return {
    role: r,
    agentId: "claude",
    wsUrl: "ws://localhost:3003/message",
    color: "#000",
    purpose: "test",
    writes: null,
    prompts: { system: "/dev/null", user: "/dev/null" },
  };
}

function roster(): RosterSpec {
  return {
    id: "test",
    name: "Test",
    description: "",
    roles: {
      planner: role("planner"),
      builder: role("builder"),
      scout: role("scout"),
      reviewer: role("reviewer"),
      documenter: role("documenter"),
    },
    protectedFiles: ["demo/software-factory-acp/", ".env"],
    dataDir: ".factory",
  };
}

function reply(text: string): MemberLikeReply {
  return { text, toolCalls: [], stopReason: "end_turn", durationMs: 1 };
}

function json(obj: Record<string, unknown>): string {
  return `\`\`\`json\n${JSON.stringify(obj)}\n\`\`\`\n`;
}

/** One artifact directory every gated envelope in these tests can point at, so artifactsExist/filesNonEmpty pass. */
function ensureArtifact(name: string): string {
  const path = join(dir, name);
  writeFileSync(path, "content\n");
  return name;
}

type Script = (call: number) => MemberLikeReply;

/** Builds a MemberFactory where each role replies according to its own scripted function of call count. */
function membersFrom(scripts: Partial<Record<RoleName, Script>>) {
  const counters: Partial<Record<RoleName, number>> = {};
  return (spec: RoleSpec): MemberLike => {
    const script = scripts[spec.role];
    return {
      id: spec.role,
      started: true,
      ask: async () => {
        const n = (counters[spec.role] ?? 0) + 1;
        counters[spec.role] = n;
        if (!script) throw new Error(`no script for role ${spec.role}`);
        return script(n);
      },
      cancel: async () => {},
      close: () => {},
    };
  };
}

function makeRun(
  git: NodeGit,
  scripts: Partial<Record<RoleName, Script>>,
  adwId = "abc12345",
): Run {
  const tracer = createTracer({
    adwId,
    eventsLogPath: join(dir, "events.jsonl"),
    intervalMs: 0,
    fetchImpl: async () => new Response("{}", { status: 200 }),
  });
  const members = new MemberPool(roster().roles, dir, { factory: membersFrom(scripts) });
  return new Run({
    adwId,
    adw: "test",
    roster: roster(),
    workspace: dir,
    git,
    members,
    tracer,
    sessionDir: join(dir, ".factory", "sessions", adwId),
  });
}

describe("prompt", () => {
  it("runs one phase against the given role and accepts", async () => {
    const git = await initRepo();
    const run = makeRun(git, {
      scout: () => reply(json({ status: "success", summary: "found it" })),
    });
    const result = await prompt(run, "where is X", { agent: "scout" });
    expect(result).toEqual({ accepted: true });
  });
});

describe("scout", () => {
  it("accepts once its artifact gate passes", async () => {
    const git = await initRepo();
    const artifact = ensureArtifact("findings.md");
    const run = makeRun(git, {
      scout: () => reply(json({ status: "success", summary: "s", artifacts: [artifact] })),
    });
    expect(await scout(run, "find X", {})).toEqual({ accepted: true });
  });
});

describe("plan", () => {
  it("plans and commits with the planner's own commit message", async () => {
    const git = await initRepo();
    const specPath = "specs/x.md";
    const run = makeRun(git, {
      planner: () => {
        mkdirSync(join(dir, "specs"), { recursive: true });
        writeFileSync(join(dir, specPath), "the plan\n");
        return reply(
          json({
            status: "success",
            summary: "planned it",
            artifacts: [specPath],
            commit_message: "plan: do the thing",
          }),
        );
      },
    });
    const result = await plan(run, "do the thing", {});
    expect(result).toEqual({ accepted: true });
    const log = await git.run(["log", "-1", "--pretty=%s"]);
    expect(log.stdout.trim()).toBe("plan: do the thing");
  });
});

describe("build", () => {
  it("builds and commits with the builder's own commit message", async () => {
    const git = await initRepo();
    const run = makeRun(git, {
      builder: () => {
        writeFileSync(join(dir, "base.txt"), "changed\n");
        return reply(
          json({
            status: "success",
            summary: "built it",
            changed_files: ["base.txt"],
            commit_message: "build: change base",
          }),
        );
      },
    });
    const result = await build(run, "implement the plan", {});
    expect(result).toEqual({ accepted: true });
    const log = await git.run(["log", "-1", "--pretty=%s"]);
    expect(log.stdout.trim()).toBe("build: change base");
  });
});

function writePlanArtifact(): void {
  mkdirSync(join(dir, "specs"), { recursive: true });
  writeFileSync(join(dir, "specs", "x.md"), "the plan\n");
}

describe("plan_build", () => {
  it("produces two commits: commit_plan then commit_build", async () => {
    const git = await initRepo();
    const run = makeRun(git, {
      planner: () => {
        writePlanArtifact();
        return reply(json({ status: "success", summary: "planned", artifacts: ["specs/x.md"] }));
      },
      builder: () => {
        writeFileSync(join(dir, "base.txt"), "built\n");
        return reply(json({ status: "success", summary: "built", changed_files: ["base.txt"] }));
      },
    });
    expect(await planBuild(run, "do it", {})).toEqual({ accepted: true });
    const log = await git.run(["log", "--pretty=%s"]);
    const subjects = log.stdout.trim().split("\n");
    expect(subjects).toHaveLength(3); // base + commit_plan + commit_build
  });
});

describe("plan_build_test", () => {
  it("commits once the suite goes green after a fix round", async () => {
    const git = await initRepo();
    process.env.FACTORY_TEST_CMD = "false"; // fails until the fix rewrites it to pass
    const run = makeRun(git, {
      planner: () => {
        writePlanArtifact();
        return reply(json({ status: "success", summary: "planned", artifacts: ["specs/x.md"] }));
      },
      builder: (call) => {
        if (call === 2) process.env.FACTORY_TEST_CMD = "true"; // the fix "fixes" it
        writeFileSync(join(dir, "base.txt"), `build ${call}\n`);
        return reply(
          json({ status: "success", summary: `attempt ${call}`, changed_files: ["base.txt"] }),
        );
      },
    });
    const result = await planBuildTest(run, "do it", {});
    expect(result).toEqual({ accepted: true });
  });

  it("gives up after MAX_FIX_LOOPS and never commits the build", async () => {
    const git = await initRepo();
    process.env.FACTORY_TEST_CMD = "false"; // always red
    const run = makeRun(git, {
      planner: () => {
        writePlanArtifact();
        return reply(json({ status: "success", summary: "planned", artifacts: ["specs/x.md"] }));
      },
      builder: (call) => {
        writeFileSync(join(dir, "base.txt"), `build ${call}\n`);
        return reply(
          json({ status: "success", summary: `attempt ${call}`, changed_files: ["base.txt"] }),
        );
      },
    });
    const result = await planBuildTest(run, "do it", {});
    expect(result.accepted).toBe(false);
    expect(result.reason).toMatch(new RegExp(`${MAX_FIX_LOOPS} fix attempt`));

    const log = await git.run(["log", "--pretty=%s"]);
    expect(log.stdout).not.toContain("commit_build");
    // Only the base commit exists: commit_plan happened, but never commit_build
    expect(log.stdout.trim().split("\n")).toHaveLength(2);
  });
});

describe("simple_sdlc", () => {
  it("produces three commits (plan, build, docs) when tests pass and review approves on the first try", async () => {
    const git = await initRepo();
    const run = makeRun(git, {
      planner: () => {
        writePlanArtifact();
        return reply(json({ status: "success", summary: "planned", artifacts: ["specs/x.md"] }));
      },
      builder: () => {
        writeFileSync(join(dir, "base.txt"), "built\n");
        return reply(json({ status: "success", summary: "built", changed_files: ["base.txt"] }));
      },
      reviewer: () => reply(json({ status: "success", summary: "looks good", approved: true })),
      documenter: () => {
        mkdirSync(join(dir, "app_docs"), { recursive: true });
        writeFileSync(join(dir, "app_docs", "change.md"), "docs\n");
        return reply(
          json({ status: "success", summary: "documented", artifacts: ["app_docs/change.md"] }),
        );
      },
    });
    const result = await simpleSdlc(run, "do it", {});
    expect(result).toEqual({ accepted: true });

    const log = await git.run(["log", "--pretty=%s"]);
    const subjects = log.stdout.trim().split("\n");
    expect(subjects).toHaveLength(4); // base + commit_plan + commit_build + commit_docs
  });

  it("revises up to MAX_REVISION_LOOPS then gives up if review never approves", async () => {
    const git = await initRepo();
    const run = makeRun(git, {
      planner: () => {
        writePlanArtifact();
        return reply(json({ status: "success", summary: "planned", artifacts: ["specs/x.md"] }));
      },
      builder: (call) => {
        writeFileSync(join(dir, "base.txt"), `built ${call}\n`);
        return reply(
          json({ status: "success", summary: `built ${call}`, changed_files: ["base.txt"] }),
        );
      },
      reviewer: () =>
        reply(
          json({
            status: "success",
            summary: "not good enough",
            approved: false,
            blocking: ["fix x"],
          }),
        ),
    });
    const result = await simpleSdlc(run, "do it", {});
    expect(result.accepted).toBe(false);
    expect(result.reason).toMatch(/review not approved/);

    // commit_build must never have happened: only base + commit_plan
    const log = await git.run(["log", "--pretty=%s"]);
    expect(log.stdout).not.toContain("commit_build");
    expect(log.stdout).not.toContain("commit_docs");
  });

  it("retests only when a revision happened after the last green test", async () => {
    const git = await initRepo();
    let reviewCalls = 0;
    const run = makeRun(git, {
      planner: () => {
        writePlanArtifact();
        return reply(json({ status: "success", summary: "planned", artifacts: ["specs/x.md"] }));
      },
      builder: (call) => {
        writeFileSync(join(dir, "base.txt"), `built ${call}\n`);
        return reply(
          json({ status: "success", summary: `built ${call}`, changed_files: ["base.txt"] }),
        );
      },
      reviewer: () => {
        reviewCalls++;
        // Approve immediately: no revision happens, so no retest phase should run
        return reply(json({ status: "success", summary: "great", approved: true }));
      },
      documenter: () => {
        mkdirSync(join(dir, "app_docs"), { recursive: true });
        writeFileSync(join(dir, "app_docs", "change.md"), "docs\n");
        return reply(
          json({ status: "success", summary: "documented", artifacts: ["app_docs/change.md"] }),
        );
      },
    });
    await simpleSdlc(run, "do it", {});
    expect(reviewCalls).toBe(1); // approved on the first review; no revise/re-review round

    // The log should show only test_1 (the build test) and no "retest" phase name.
    const events = JSON.parse(
      `[${readFileSync(join(dir, "events.jsonl"), "utf8").trim().split("\n").join(",")}]`,
    );
    const phaseNames = new Set(events.map((e: { phase_id?: string }) => e.phase_id));
    const hasRetest = [...phaseNames].some(
      (id) => typeof id === "string" && id.endsWith("_retest"),
    );
    expect(hasRetest).toBe(false);
  });
});
