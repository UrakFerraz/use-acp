import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GenericOutput } from "./envelopes.ts";
import { CancelledError, GateFailure, JSON_FIX_ATTEMPTS } from "./execute.ts";
import { artifactsExist } from "./gates.ts";
import { NodeGit } from "./git.ts";
import type { MemberFactory, MemberLike, MemberLikeReply } from "./member-pool.ts";
import { MemberPool } from "./member-pool.ts";
import { PermissionBreach } from "./permissions.ts";
import type { RoleSpec, RosterSpec } from "./roster.ts";
import { Run } from "./runner.ts";
import { createTracer, type FactoryTracer } from "./tracer.ts";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

let dir: string;
let originalCwd: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "factory-execute-"));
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
  writeFileSync(join(dir, "tracked.ts"), "export const a = 1;\n");
  await git.run(["add", "--", "tracked.ts"]);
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
    prompts: {
      system: join(MODULE_DIR, "prompts", "builder", "system.md"),
      user: join(MODULE_DIR, "prompts", "builder", "user.md"),
    },
    ...overrides,
  };
}

function roster(overrides: Partial<RosterSpec> = {}): RosterSpec {
  const r = role();
  return {
    id: "test",
    name: "Test",
    description: "",
    roles: { planner: r, builder: r, scout: r, reviewer: r, documenter: r },
    protectedFiles: ["demo/software-factory-acp/", ".env"],
    dataDir: ".factory",
    ...overrides,
  };
}

/** A member whose replies come from a queue of handlers, one per ask() call. */
function scriptedMember(
  handlers: Array<() => MemberLikeReply | Promise<MemberLikeReply>>,
): MemberLike {
  let i = 0;
  return {
    id: "fake",
    started: true,
    sessionId: "s1",
    ask: async () => {
      const handler = handlers[Math.min(i, handlers.length - 1)] as () =>
        | MemberLikeReply
        | Promise<MemberLikeReply>;
      i++;
      return handler();
    },
    cancel: async () => {},
    close: () => {},
  };
}

function reply(
  text: string,
  stopReason: MemberLikeReply["stopReason"] = "end_turn",
): MemberLikeReply {
  return { text, toolCalls: [], stopReason, durationMs: 1 };
}

function envelopeText(obj: Record<string, unknown>): string {
  return `Done.\n\`\`\`json\n${JSON.stringify(obj)}\n\`\`\`\n`;
}

function makeRun(git: NodeGit, factory: MemberFactory, opts: { signal?: AbortSignal } = {}): Run {
  const tracer: FactoryTracer = createTracer({
    adwId: "abc12345",
    eventsLogPath: join(dir, "events.jsonl"),
    intervalMs: 0,
    fetchImpl: async () => new Response("{}", { status: 200 }),
  });
  const members = new MemberPool(roster().roles, dir, { factory });
  return new Run({
    adwId: "abc12345",
    adw: "build",
    roster: roster(),
    workspace: dir,
    git,
    members,
    tracer,
    sessionDir: join(dir, ".factory", "sessions", "abc12345"),
    signal: opts.signal,
  });
}

async function runPhase(run: Run, fn: Parameters<Run["phase"]>[1]) {
  return run.phase({ name: "build", kind: "build", description: "Implements the plan" }, fn);
}

describe("executeAgentCall", () => {
  it("happy path: parses on the first reply, enforces permissions, returns the envelope", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const member = scriptedMember([
      () => {
        writeFileSync(join(dir, "tracked.ts"), "export const a = 2;\n");
        return reply(envelopeText({ status: "success", summary: "did it" }));
      },
    ]);
    const run = makeRun(git, () => member);

    const envelope = await runPhase(run, (ph) =>
      ph.call({
        role: "builder",
        purpose: "build it",
        output: { name: "generic", schema: GenericOutput },
        prompt: "do the thing",
      }),
    );

    expect(envelope).toMatchObject({ status: "success", summary: "did it" });
    expect(run.touchedPaths).toEqual(["tracked.ts"]);
  });

  it("retries a bad JSON reply up to JSON_FIX_ATTEMPTS times, then succeeds", async () => {
    const git = await initRepo();
    process.chdir(dir);
    let calls = 0;
    const member = scriptedMember([
      () => {
        calls++;
        return reply("not json at all");
      },
      () => {
        calls++;
        return reply("still not json");
      },
      () => {
        calls++;
        return reply(envelopeText({ status: "success", summary: "ok" }));
      },
    ]);
    const run = makeRun(git, () => member);

    const envelope = await runPhase(run, (ph) =>
      ph.call({
        role: "builder",
        purpose: "p",
        output: { name: "generic", schema: GenericOutput },
        prompt: "x",
      }),
    );
    expect(envelope).toMatchObject({ status: "success" });
    expect(calls).toBe(1 + JSON_FIX_ATTEMPTS);
  });

  it("throws once JSON_FIX_ATTEMPTS is exhausted", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const member = scriptedMember([() => reply("never valid json")]);
    const run = makeRun(git, () => member);

    await expect(
      runPhase(run, (ph) =>
        ph.call({
          role: "builder",
          purpose: "p",
          output: { name: "generic", schema: GenericOutput },
          prompt: "x",
        }),
      ),
    ).rejects.toThrow(/never returned a valid/);
  });

  it("a gate violation triggers a correction resend to the same member", async () => {
    const git = await initRepo();
    process.chdir(dir);
    let calls = 0;
    const member = scriptedMember([
      () => {
        calls++;
        // Claims an artifact that doesn't exist yet
        return reply(envelopeText({ status: "success", summary: "s", artifacts: ["missing.txt"] }));
      },
      () => {
        calls++;
        writeFileSync(join(dir, "missing.txt"), "now it exists");
        return reply(envelopeText({ status: "success", summary: "s", artifacts: ["missing.txt"] }));
      },
    ]);
    const run = makeRun(git, () => member);

    const envelope = await runPhase(run, (ph) =>
      ph.call({
        role: "builder",
        purpose: "p",
        output: { name: "generic", schema: GenericOutput },
        prompt: "x",
        gates: [artifactsExist],
        retries: 1,
      }),
    );
    expect(calls).toBe(2);
    expect(envelope).toMatchObject({ status: "success" });
  });

  it("throws GateFailure once gate retries are exhausted", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const member = scriptedMember([
      () => reply(envelopeText({ status: "success", summary: "s", artifacts: ["missing.txt"] })),
    ]);
    const run = makeRun(git, () => member);

    await expect(
      runPhase(run, (ph) =>
        ph.call({
          role: "builder",
          purpose: "p",
          output: { name: "generic", schema: GenericOutput },
          prompt: "x",
          gates: [artifactsExist],
        }),
      ),
    ).rejects.toBeInstanceOf(GateFailure);
  });

  it("a permission breach rolls back the write and fails, even when gates passed", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const member = scriptedMember([
      () => {
        writeFileSync(join(dir, "tracked.ts"), "export const a = 999;\n"); // outside writes: []
        return reply(envelopeText({ status: "success", summary: "s" }));
      },
    ]);
    const run = makeRun(git, () => member);
    const readOnlyRoster = roster({
      roles: {
        planner: role({ writes: [] }),
        builder: role({ writes: [] }),
        scout: role({ writes: [] }),
        reviewer: role({ writes: [] }),
        documenter: role({ writes: [] }),
      },
    });
    const restrictedRun = new Run({
      adwId: run.adwId,
      adw: run.adw,
      roster: readOnlyRoster,
      workspace: dir,
      git,
      members: run.members,
      tracer: run.tracer,
      sessionDir: run.sessionDir,
    });

    await expect(
      runPhase(restrictedRun, (ph) =>
        ph.call({
          role: "builder",
          purpose: "p",
          output: { name: "generic", schema: GenericOutput },
          prompt: "x",
        }),
      ),
    ).rejects.toBeInstanceOf(PermissionBreach);

    expect(readFileSync(join(dir, "tracked.ts"), "utf8")).toBe("export const a = 1;\n");
  });

  it("throws a plain Error when the envelope itself reports status: fail", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const member = scriptedMember([
      () => reply(envelopeText({ status: "fail", summary: "couldn't do it" })),
    ]);
    const run = makeRun(git, () => member);

    await expect(
      runPhase(run, (ph) =>
        ph.call({
          role: "builder",
          purpose: "p",
          output: { name: "generic", schema: GenericOutput },
          prompt: "x",
        }),
      ),
    ).rejects.toThrow(/reported failure/);
  });

  it("sends the system prompt only on the first send for a role, plain text after", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const seen: string[] = [];
    const member: MemberLike = {
      id: "fake",
      started: true,
      ask: async (task: string) => {
        seen.push(task);
        return reply(envelopeText({ status: "success", summary: "s" }));
      },
      cancel: async () => {},
      close: () => {},
    };
    const run = makeRun(git, () => member);

    await runPhase(run, (ph) =>
      ph.call({
        role: "builder",
        purpose: "p",
        output: { name: "generic", schema: GenericOutput },
        prompt: "first",
      }),
    );
    await run.phase(
      { name: "build2", kind: "build", description: "Implements more of the plan" },
      (ph) =>
        ph.call({
          role: "builder",
          purpose: "p",
          output: { name: "generic", schema: GenericOutput },
          prompt: "second",
        }),
    );

    expect(seen[0]).toContain("<system_instructions>");
    expect(seen[1]).not.toContain("<system_instructions>");
  });

  it("throws CancelledError promptly when the run's signal is already aborted", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const controller = new AbortController();
    controller.abort();
    const member = scriptedMember([() => reply(envelopeText({ status: "success", summary: "s" }))]);
    const run = makeRun(git, () => member, { signal: controller.signal });

    await expect(
      runPhase(run, (ph) =>
        ph.call({
          role: "builder",
          purpose: "p",
          output: { name: "generic", schema: GenericOutput },
          prompt: "x",
        }),
      ),
    ).rejects.toBeInstanceOf(CancelledError);
  });

  it("throws CancelledError when the member reports stopReason cancelled", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const member = scriptedMember([() => reply("", "cancelled")]);
    const run = makeRun(git, () => member);

    await expect(
      runPhase(run, (ph) =>
        ph.call({
          role: "builder",
          purpose: "p",
          output: { name: "generic", schema: GenericOutput },
          prompt: "x",
        }),
      ),
    ).rejects.toBeInstanceOf(CancelledError);
  });
});
