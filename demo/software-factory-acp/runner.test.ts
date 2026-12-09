import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NodeGit } from "./git.ts";
import { CancelledError, engineerName } from "./runner.ts";
import { initRepo, makeRun } from "./test-support.ts";

let dir: string;
let git: NodeGit;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-runner-"));
  git = await initRepo(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const request = {
  name: "request",
  kind: "engineer",
  owner: "tester",
  description: "Capture the incoming ask",
} as const;

describe("Run", () => {
  it("opens the run's trace row with the ADW, engineer and config", () => {
    const { recorder } = makeRun({ dir, git, members: {}, adw: "plan_build" });
    expect(recorder.run).toMatchObject({
      adw_name: "adw_plan_build",
      engineer: "tester",
      config_id: "claude",
      status: "running",
      total_tokens: 0,
    });
  });

  it("numbers phases from 1 and writes the full row when a phase opens", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    await run.phase(request, async () => {});
    await run.phase(
      { name: "commit", kind: "code", owner: "git", description: "Land the change" },
      async () => {},
    );

    expect([...recorder.phases.keys()]).toEqual(["abc12345_01_request", "abc12345_02_commit"]);
    expect(recorder.phases.get("abc12345_01_request")).toMatchObject({
      seq: 1,
      kind: "engineer",
      owner: "tester",
      description: "Capture the incoming ask",
      status: "success",
      retries: 0,
    });
    expect(recorder.phases.get("abc12345_01_request")?.started_at).toEqual(expect.any(String));
    expect(recorder.phases.get("abc12345_01_request")?.ended_at).toEqual(expect.any(String));
    expect(recorder.events.map((e) => `${e.type}:${e.name}`)).toEqual([
      "phase_start:request",
      "phase_end:request",
      "phase_start:commit",
      "phase_end:commit",
    ]);
  });

  it("an engineer phase's logged input becomes the run's request", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    await run.phase(request, async (ph) => ph.log({ input: "x".repeat(600) }));
    expect(recorder.run.request).toHaveLength(500);
  });

  it("a throwing phase fails, records the error, fails the run, and rethrows", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    await expect(
      run.phase(request, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    expect(recorder.phases.get("abc12345_01_request")).toMatchObject({
      status: "fail",
      error: "boom",
    });
    expect(recorder.events.map((e) => e.type)).toEqual(["phase_start", "error", "phase_end"]);
    expect(recorder.run).toMatchObject({ status: "fail", error: "boom" });
  });

  it("rejects a phase whose description only restates its name, before opening it", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    await expect(run.phase({ ...request, description: "Request" }, async () => {})).rejects.toThrow(
      /only restates/,
    );
    expect(recorder.events).toEqual([]);
  });

  it("ph.call is only valid inside an agent phase", async () => {
    const { run } = makeRun({ dir, git, members: {} });
    await expect(
      run.phase(request, (ph) =>
        ph.call({ output: { name: "X", schema: {} as never }, prompt: "" }),
      ),
    ).rejects.toThrow("only valid inside an agent phase");
  });

  it("an aborted run refuses to open another phase, and finishes cancelled", async () => {
    const controller = new AbortController();
    const { run, recorder } = makeRun({ dir, git, members: {}, signal: controller.signal });
    controller.abort();
    await expect(run.phase(request, async () => {})).rejects.toBeInstanceOf(CancelledError);
    expect(run.finish(false, "cancelled")).toBe("cancelled");
    expect(recorder.run.status).toBe("cancelled");
  });
});

describe("Run.finish", () => {
  it("succeeds only when every phase passed AND the run was accepted", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    await run.phase(request, async () => {});
    expect(run.finish(false, "the suite still failed")).toBe("fail");
    const notAccepted = recorder.events.find((e) => e.name === "not_accepted");
    expect(notAccepted?.payload).toEqual({ reason: "the suite still failed" });
    expect(recorder.run).toMatchObject({ status: "fail", error: "the suite still failed" });
  });

  it("is settled by the first call", async () => {
    const { run } = makeRun({ dir, git, members: {} });
    await run.phase(request, async () => {});
    expect(run.finish()).toBe("success");
    expect(run.finish(false)).toBe("success");
  });

  it("a run with no phases never succeeds", () => {
    const { run } = makeRun({ dir, git, members: {} });
    expect(run.finish()).toBe("fail");
  });
});

describe("Run.commit", () => {
  it("commits only the paths agents touched, then starts a new segment", async () => {
    const { run } = makeRun({ dir, git, members: {} });
    writeFileSync(join(dir, "mine.ts"), "1");
    writeFileSync(join(dir, "operator.ts"), "not the agent's");
    run.recordTouched(["mine.ts"]);

    const sha = await run.commit("Add mine");
    expect(sha).toMatch(/^[0-9a-f]{7,}$/);
    const shown = await git.run(["show", "--name-only", "--format=%s", "HEAD"]);
    expect(shown.stdout.trim().split("\n")).toEqual(["Add mine", "", "mine.ts"]);
    expect(run.touchedPaths).toEqual([]);
  });

  it("never commits what a tool wrote to its own output directory", async () => {
    const { run } = makeRun({ dir, git, members: {} });
    mkdirSync(join(dir, ".playwright-mcp"), { recursive: true });
    writeFileSync(join(dir, ".playwright-mcp", "console-1.log"), "log");
    writeFileSync(join(dir, "mine.ts"), "1");
    run.recordTouched(["mine.ts", ".playwright-mcp/console-1.log"]);
    expect(run.touchedPaths).toEqual(["mine.ts"]);
    await run.commit("Add mine");
    const shown = await git.run(["show", "--name-only", "--format=", "HEAD"]);
    expect(shown.stdout.trim()).toBe("mine.ts");
  });

  it("raises when nothing was touched, like upstream's commit_all", async () => {
    const { run } = makeRun({ dir, git, members: {} });
    await expect(run.commit("empty")).rejects.toThrow(/nothing to commit/);
  });
});

describe("usage and quality", () => {
  it("sends run totals as absolute values", () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    run.addUsage(100, 0.5);
    run.addUsage(50, 0.25);
    expect(recorder.run).toMatchObject({ total_tokens: 150, total_cost: 0.75 });
  });

  it("traces each quality check as a quality:<name> tool_call of the current phase", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    await run.phase(
      { name: "test_1", kind: "code", owner: "quality", description: "Run the suite" },
      async () => {
        const ctx = run.qualityContext();
        expect(ctx.logDir("test")).toBe(
          join(dir, ".factory", "sessions", "abc12345", "context_handoff", "quality", "01_test"),
        );
        ctx.onCheck?.(
          {
            name: "test",
            command: "pnpm run test",
            returncode: 1,
            passed: false,
            skipped: false,
            duration_seconds: 1.5,
            output_artifact: "x",
            output_tail: "",
          },
          { startedAt: "2026-09-20T10:00:00.000Z", endedAt: "2026-09-20T10:00:01.500Z" },
        );
      },
    );
    expect(recorder.events.find((e) => e.type === "tool_call")).toMatchObject({
      name: "quality:test",
      phase_id: "abc12345_01_test_1",
      started_at: "2026-09-20T10:00:00.000Z",
      ended_at: "2026-09-20T10:00:01.500Z",
      payload: { ok: false, returncode: 1, duration_ms: 1500 },
    });
  });
});

describe("engineerName", () => {
  it("prefers ENGINEER_NAME, then git's user.name", async () => {
    const saved = process.env.ENGINEER_NAME;
    try {
      process.env.ENGINEER_NAME = "dan";
      expect(await engineerName(git)).toBe("dan");
      delete process.env.ENGINEER_NAME;
      expect(await engineerName(git)).toBe("Test");
    } finally {
      if (saved === undefined) delete process.env.ENGINEER_NAME;
      else process.env.ENGINEER_NAME = saved;
    }
  });
});
