import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NodeGit } from "./git.ts";
import { MemberPool } from "./member-pool.ts";
import type { RoleSpec, RosterSpec } from "./roster.ts";
import { Run } from "./runner.ts";
import { createTracer } from "./tracer.ts";

let dir: string;
let originalCwd: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "factory-runner-"));
  originalCwd = process.cwd();
});

afterEach(() => {
  process.chdir(originalCwd);
  rmSync(dir, { recursive: true, force: true });
});

async function initRepo(): Promise<NodeGit> {
  const git = new NodeGit(dir);
  await git.run(["init", "-q", "-b", "main"]);
  await git.run(["config", "user.email", "test@example.com"]);
  await git.run(["config", "user.name", "Test"]);
  writeFileSync(join(dir, "base.txt"), "base\n");
  await git.run(["add", "--", "base.txt"]);
  await git.run(["commit", "-q", "-m", "base"]);
  return git;
}

function role(overrides: Partial<RoleSpec> = {}): RoleSpec {
  return {
    role: "builder",
    agentId: "claude",
    wsUrl: "ws://localhost:3003/message",
    color: "#000",
    purpose: "test",
    writes: null,
    prompts: { system: "/dev/null", user: "/dev/null" },
    ...overrides,
  };
}

function roster(): RosterSpec {
  const r = role();
  return {
    id: "test",
    name: "Test",
    description: "",
    roles: { planner: r, builder: r, scout: r, reviewer: r, documenter: r },
    protectedFiles: ["demo/software-factory-acp/", ".env"],
    dataDir: ".factory",
  };
}

function makeRun(git: NodeGit): Run {
  const tracer = createTracer({
    adwId: "abc12345",
    eventsLogPath: join(dir, "events.jsonl"),
    intervalMs: 0,
    fetchImpl: async () => new Response("{}", { status: 200 }),
  });
  const members = new MemberPool(roster().roles, dir, {
    factory: () => ({
      id: "x",
      started: true,
      ask: async () => ({ text: "", toolCalls: [], stopReason: "end_turn", durationMs: 0 }),
      cancel: async () => {},
      close: () => {},
    }),
  });
  return new Run({
    adwId: "abc12345",
    adw: "build",
    roster: roster(),
    workspace: dir,
    git,
    members,
    tracer,
    sessionDir: join(dir, ".factory", "sessions", "abc12345"),
  });
}

describe("Run.phase", () => {
  it("builds phaseId as {adwId}_{seq:02}_{name} and increments seq", async () => {
    const git = await initRepo();
    const run = makeRun(git);
    const p1 = await run.phase(
      { name: "plan", kind: "plan", description: "Turns the ask into a plan" },
      (ph) => Promise.resolve(ph.phase.phaseId),
    );
    const p2 = await run.phase(
      { name: "build", kind: "build", description: "Implements the plan" },
      (ph) => Promise.resolve(ph.phase.phaseId),
    );
    expect(p1).toBe("abc12345_00_plan");
    expect(p2).toBe("abc12345_01_build");
  });

  it("rejects a blank description", async () => {
    const git = await initRepo();
    const run = makeRun(git);
    await expect(
      run.phase({ name: "plan", kind: "plan", description: "   " }, async () => {}),
    ).rejects.toThrow(/blank/);
  });

  it("rejects a description that just restates the phase name (case/underscore/period-insensitive)", async () => {
    const git = await initRepo();
    const run = makeRun(git);
    await expect(
      run.phase(
        { name: "commit_plan", kind: "commit", description: "Commit Plan." },
        async () => {},
      ),
    ).rejects.toThrow(/restates the phase name/);
  });

  it("accepts a real description that differs from the phase name", async () => {
    const git = await initRepo();
    const run = makeRun(git);
    const result = await run.phase(
      { name: "commit_plan", kind: "commit", description: "Commits the plan the planner wrote" },
      async () => "ok",
    );
    expect(result).toBe("ok");
  });

  it("a thrown error inside fn marks the phase failed and rethrows", async () => {
    const git = await initRepo();
    const run = makeRun(git);
    await expect(
      run.phase({ name: "build", kind: "build", description: "Implements the plan" }, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });
});

describe("Run.commit", () => {
  it("commits only the paths touched via recordTouched, then clears them", async () => {
    const git = await initRepo();
    const run = makeRun(git);
    writeFileSync(join(dir, "base.txt"), "changed\n");
    run.recordTouched(["base.txt"]);

    const sha = await run.phase(
      { name: "build", kind: "build", description: "Implements the plan" },
      async (ph) => run.commit(ph, "factory(abc12345): changed base"),
    );
    expect(sha).toMatch(/^[0-9a-f]+$/);
    expect(run.touchedPaths).toEqual([]);

    const log = await git.run(["log", "-1", "--pretty=%s"]);
    expect(log.stdout.trim()).toBe("factory(abc12345): changed base");
  });

  it("is a no-op when nothing was touched", async () => {
    const git = await initRepo();
    const run = makeRun(git);
    const sha = await run.phase(
      { name: "build", kind: "build", description: "Implements the plan" },
      async (ph) => run.commit(ph, "nothing to commit"),
    );
    expect(sha).toBeUndefined();
  });

  it("is a no-op when FACTORY_COMMITS=off", async () => {
    const git = await initRepo();
    const run = makeRun(git);
    writeFileSync(join(dir, "base.txt"), "changed again\n");
    run.recordTouched(["base.txt"]);
    const prev = process.env.FACTORY_COMMITS;
    process.env.FACTORY_COMMITS = "off";
    try {
      const sha = await run.phase(
        { name: "build", kind: "build", description: "Implements the plan" },
        async (ph) => run.commit(ph, "should not happen"),
      );
      expect(sha).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env.FACTORY_COMMITS;
      else process.env.FACTORY_COMMITS = prev;
    }
  });
});

describe("Run.finish", () => {
  it("reports success, fail, or cancelled based on accepted and the abort signal", async () => {
    const git = await initRepo();
    expect(makeRun(git).finish()).toBe("success");
    expect(makeRun(git).finish(false, "bad plan")).toBe("fail");

    const controller = new AbortController();
    controller.abort();
    const tracer = createTracer({
      adwId: "x",
      eventsLogPath: join(dir, "events2.jsonl"),
      intervalMs: 0,
      fetchImpl: async () => new Response("{}", { status: 200 }),
    });
    const cancelledRun = new Run({
      adwId: "x",
      adw: "build",
      roster: roster(),
      workspace: dir,
      git,
      members: new MemberPool(roster().roles, dir, {
        factory: () => ({
          id: "x",
          started: true,
          ask: async () => ({ text: "", toolCalls: [], stopReason: "end_turn", durationMs: 0 }),
          cancel: async () => {},
          close: () => {},
        }),
      }),
      tracer,
      sessionDir: dir,
      signal: controller.signal,
    });
    expect(cancelledRun.finish()).toBe("cancelled");
  });

  it("is idempotent: a second call returns the first result", async () => {
    const git = await initRepo();
    const run = makeRun(git);
    expect(run.finish(true)).toBe("success");
    expect(run.finish(false, "ignored")).toBe("success");
  });
});
