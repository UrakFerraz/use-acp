import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BlockedError } from "./errors.ts";
import type { NodeGit } from "./git.ts";
import { PermissionBreach } from "./permissions.ts";
import { classifyFailure, RecoverableError, RecoveryExhaustedError, recover } from "./recovery.ts";
import { CancelledError, type Run } from "./runner.ts";
import { initRepo, makeRun } from "./test-support.ts";

let dir: string;
let git: NodeGit;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-recovery-"));
  git = await initRepo(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A code phase that fails the first `failures` times it runs, with `error` */
function flaky(
  run: Run,
  failures: number,
  error: () => Error = () => new RecoverableError("smoke printed nothing"),
) {
  let calls = 0;
  return (round: number) =>
    run.phase(
      {
        name: round === 0 ? "smoke" : `smoke_retry_${round}`,
        kind: "code",
        owner: "quality",
        description: "Run the result",
      },
      async () => {
        calls++;
        if (calls <= failures) throw error();
        return "Hello, world!";
      },
    );
}

/** A repair loop that records each round, as a code phase standing in for repair -> verify */
function repairs(run: Run) {
  const seen: Array<{ failure: string; round: number }> = [];
  return {
    seen,
    repair: (failure: string, round: number) =>
      run.phase(
        { name: `repair_${round}`, kind: "code", owner: "quality", description: "Repair" },
        async () => {
          seen.push({ failure, round });
        },
      ),
  };
}

describe("classifyFailure", () => {
  it("stops at once on what no repair can change", () => {
    expect(classifyFailure(new CancelledError())).toBe("hard");
    expect(classifyFailure(new PermissionBreach("wrote .env", {}))).toBe("hard");
    expect(classifyFailure(new BlockedError("start yarn dev"))).toBe("hard");
    const aborted = new AbortController();
    aborted.abort();
    expect(classifyFailure(new RecoverableError("x"), aborted.signal)).toBe("hard");
    expect(classifyFailure(new TypeError("cannot read properties of undefined"))).toBe("hard");
  });
  it("tells a dead connection from broken work", () => {
    expect(classifyFailure(new Error("ACP connection closed"))).toBe("infra");
    expect(classifyFailure(new Error('builder reported status="fail": no'))).toBe("work");
    expect(classifyFailure(new RecoverableError("Strapi never served /api/x"))).toBe("work");
  });
});

describe("recover", () => {
  it("passes straight through when the stage passes", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    const { seen, repair } = repairs(run);
    const out = await recover(run, { stage: "smoke", attempt: flaky(run, 0), repair });
    expect(out).toBe("Hello, world!");
    expect(seen).toEqual([]);
    expect(recorder.phaseNames()).toEqual(["smoke"]);
  });

  it("repairs and retries in the same run, and the run still ends green", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    const { seen, repair } = repairs(run);
    const out = await recover(run, { stage: "smoke", attempt: flaky(run, 2), repair });
    expect(out).toBe("Hello, world!");
    expect(recorder.phaseNames()).toEqual([
      "smoke",
      "repair_1",
      "smoke_retry_1",
      "repair_2",
      "smoke_retry_2",
    ]);
    expect(seen.map((s) => s.failure)).toEqual(["smoke printed nothing", "smoke printed nothing"]);
    // the failed attempts stay in the trace, marked recovered
    expect(run.phases.filter((p) => p.outcome === "recovered").map((p) => p.params.name)).toEqual([
      "smoke",
      "smoke_retry_1",
    ]);
    expect(recorder.run.status).toBe("running");
    expect(run.finish(true)).toBe("success");
  });

  it("gives up after the rounds run out, with the last failure", async () => {
    const { run } = makeRun({ dir, git, members: {} });
    const { repair } = repairs(run);
    const failing = recover(run, { stage: "smoke", attempt: flaky(run, 99), repair, max: 2 });
    await expect(failing).rejects.toBeInstanceOf(RecoveryExhaustedError);
    await expect(failing).rejects.toThrow("smoke still failed after 2 repair round(s)");
    expect(run.finish(false, "gave up")).toBe("fail");
  });

  it("never repairs a hard failure", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    const { seen, repair } = repairs(run);
    const blocked = recover(run, {
      stage: "smoke",
      attempt: flaky(run, 1, () => new BlockedError("Strapi isn't running")),
      repair,
    });
    await expect(blocked).rejects.toBeInstanceOf(BlockedError);
    expect(seen).toEqual([]);
    expect(recorder.phaseNames()).toEqual(["smoke"]);
  });

  it("retries a dead connection with no repair round", async () => {
    const { run, recorder } = makeRun({ dir, git, members: {} });
    const { seen, repair } = repairs(run);
    const out = await recover(run, {
      stage: "smoke",
      attempt: flaky(run, 1, () => new Error("ACP connection closed")),
      repair,
    });
    expect(out).toBe("Hello, world!");
    expect(seen).toEqual([]);
    expect(recorder.phaseNames()).toEqual(["smoke", "smoke_retry_1"]);
  });

  it("counts a failing repair as the round's failure and carries on", async () => {
    const { run } = makeRun({ dir, git, members: {} });
    let repairCalls = 0;
    const out = await recover(run, {
      stage: "smoke",
      attempt: flaky(run, 1),
      repair: (_failure, round) =>
        run.phase(
          { name: `repair_${round}`, kind: "code", owner: "quality", description: "Repair" },
          async () => {
            repairCalls++;
            if (repairCalls === 1) throw new RecoverableError("the checks still fail");
          },
        ),
    });
    expect(out).toBe("Hello, world!");
    expect(repairCalls).toBe(2);
    expect(run.finish(true)).toBe("success");
  });
});

describe("the factory runs under Node's own type stripping", () => {
  it("loads every ADW module (vitest transpiles; the hub runs node --experimental-strip-types)", () => {
    // Parameter properties, enums and namespaces pass tsc and vitest, then crash the hub's factory
    const out = spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "--input-type=module",
        "-e",
        'await import("./adws/index.ts")',
      ],
      { cwd: import.meta.dirname, encoding: "utf8", timeout: 30_000 },
    );
    expect(out.stderr).not.toMatch(/SyntaxError|ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX/);
    expect(out.status).toBe(0);
  });
});
