import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GateFailure, JSON_FIX_ATTEMPTS } from "./agents.ts";
import { BuildOutput, GenericOutput, PlanOutput } from "./data-types.ts";
import { AgentTimeoutError, BlockedError } from "./errors.ts";
import { artifactsExist, diffMatchesClaims } from "./gates.ts";
import type { NodeGit } from "./git.ts";
import { PermissionBreach } from "./permissions.ts";
import { CancelledError } from "./runner.ts";
import {
  envelopeText,
  initRepo,
  makeRun,
  recordingObservability,
  reply,
  scriptedMember,
} from "./test-support.ts";

let dir: string;
let git: NodeGit;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-agents-"));
  git = await initRepo(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const buildPhase = (retries = 0) =>
  ({
    name: "build",
    kind: "agent",
    owner: "builder",
    description: "Implement the request",
    retries,
  }) as const;
const ok = (extra: Record<string, unknown> = {}) =>
  envelopeText({ status: "success", summary: "did it", ...extra });

describe("executeAgentCall", () => {
  it("sends the system prompt wrapped around the agent's first turn only", async () => {
    const builder = scriptedMember("builder", [ok(), ok()]);
    const { run } = makeRun({ dir, git, members: { builder } });
    await run.phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "first ask" }));
    await run.phase({ ...buildPhase(), name: "fix_1", description: "Repair it" }, (ph) =>
      ph.call({ output: GenericOutput, prompt: "second ask" }),
    );
    expect(builder.asked[0]).toMatch(/^<system_instructions>\n# Builder Agent/);
    expect(builder.asked[0]).toContain("first ask");
    expect(builder.asked[1]).not.toContain("<system_instructions>");
    expect(builder.asked[1]).toContain("second ask");
  });

  it("renders the previous envelope as 2-space JSON, or (none)", async () => {
    const builder = scriptedMember("builder", [ok(), ok()]);
    const { run, recorder } = makeRun({ dir, git, members: { builder } });
    await run.phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p" }));
    await run.phase({ ...buildPhase(), name: "fix_1", description: "Repair it" }, (ph) =>
      ph.call({ output: GenericOutput, prompt: "p", previous: { passed: false } }),
    );
    expect(recorder.prompts[0]?.user_prompt).toContain("(none)");
    expect(recorder.prompts[1]?.user_prompt).toContain('{\n  "passed": false\n}');
    expect(existsSync(join(dir, ".factory/sessions/abc12345/builder/prompts/user.md"))).toBe(true);
  });

  it("adds a call's own prompt values without letting them replace the standard ones", async () => {
    const builder = scriptedMember("builder", [ok()]);
    const { run, recorder } = makeRun({ dir, git, members: { builder } });
    await run.phase(buildPhase(), (ph) =>
      ph.call({ output: GenericOutput, prompt: "the real ask", vars: { prompt: "an override" } }),
    );
    expect(recorder.prompts[0]?.user_prompt).toContain("the real ask");
    expect(recorder.prompts[0]?.user_prompt).not.toContain("an override");
  });

  it("records every send, JSON fixes included, for the chat session's observability", async () => {
    const builder = scriptedMember("builder", [
      reply("not json", { usage: { inputTokens: 5, outputTokens: 1, totalTokens: 6 } }),
      ok(),
    ]);
    const { observability, sends } = recordingObservability();
    const { run } = makeRun({
      dir,
      git,
      members: { builder },
      observability,
      acpSessionId: "chat-1",
    });
    await run.phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p" }));

    expect(sends.map((s) => [s.phaseId, s.agent.name, s.n])).toEqual([
      ["abc12345_01_build", "builder", 1],
      ["abc12345_01_build", "builder", 2],
    ]);
    expect(sends[0]).toMatchObject({
      adwId: "abc12345",
      acpSessionId: "chat-1",
      attempt: 0,
      agent: { coding_agent: "claude", thinking: "medium" },
      member: { sessionId: "session-builder" },
      reply: { usage: { totalTokens: 6 } },
    });
  });

  it("records nothing for a send the member never answered", async () => {
    const builder = scriptedMember("builder", []);
    builder.ask = async () => {
      throw new Error("socket closed");
    };
    const { observability, sends } = recordingObservability();
    const { run } = makeRun({ dir, git, members: { builder }, observability });
    await run
      .phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p" }))
      .catch(() => {});
    expect(sends).toEqual([]);
  });

  it("traces agent_start, the valid envelope, handoff and agent_end with the phase's spend", async () => {
    let cost = 0;
    const builder = scriptedMember("builder", [
      () => {
        cost += 0.4;
        return reply(ok({ artifacts: [] }), {
          usage: { inputTokens: 100, outputTokens: 20, totalTokens: 900, cachedReadTokens: 780 },
        });
      },
    ]);
    Object.defineProperty(builder, "lastCost", { get: () => cost });
    Object.defineProperty(builder, "lastContext", { get: () => ({ used: 900, size: 200_000 }) });
    const { run, recorder } = makeRun({ dir, git, members: { builder } });
    await run.phase(buildPhase(), (ph) => ph.call({ output: BuildOutput, prompt: "p" }));

    const types = recorder.events.map((e) => e.type);
    expect(types).toEqual(["phase_start", "agent_start", "handoff", "agent_end", "phase_end"]);
    expect(recorder.events[1]?.payload).toMatchObject({
      coding_agent: "claude",
      thinking: "medium",
      color: "#3987e5",
      purpose: expect.stringContaining("Implement the plan"),
      writes: null,
    });
    const end = recorder.events[3];
    expect(end?.tokens).toBe(900);
    expect(end?.payload).toMatchObject({
      cost: 0.4,
      usage: { input_tokens: 100, output_tokens: 20, cache_read_tokens: 780, total_tokens: 900 },
      context_tokens: 900,
      context_window: 200_000,
    });
    expect(recorder.envelopes).toEqual([
      expect.objectContaining({
        agent: "builder",
        output_type: "BuildOutput",
        valid: true,
        attempt: 1,
      }),
    ]);
    expect(recorder.agents.get("builder")).toMatchObject({
      coding_agent: "claude",
      session_id: "session-builder",
      context_tokens: 900,
    });
    expect(recorder.run).toMatchObject({ total_tokens: 900, total_cost: 0.4 });
  });

  it("corrects bad JSON in the same session, recording each invalid attempt", async () => {
    const builder = scriptedMember("builder", ["no json here", ok()]);
    const { run, recorder } = makeRun({ dir, git, members: { builder } });
    await run.phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p" }));

    expect(builder.asked[1]).toMatch(
      /^Your response was not valid JSON for the required structure/,
    );
    expect(builder.asked[1]).toContain("status, summary, artifacts, notes_for_next_agent");
    expect(recorder.envelopes.map((e) => [e.valid, e.attempt])).toEqual([
      [false, 1],
      [true, 2],
    ]);
    expect(recorder.envelopes[0]?.raw).toBe("no json here");
  });

  it(`gives up after ${JSON_FIX_ATTEMPTS} JSON corrections`, async () => {
    const builder = scriptedMember("builder", ["nope"]);
    const { run } = makeRun({ dir, git, members: { builder } });
    await expect(
      run.phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p" })),
    ).rejects.toThrow("builder never produced valid GenericOutput JSON");
    expect(builder.asked).toHaveLength(JSON_FIX_ATTEMPTS + 1);
  });

  it("feeds gate violations back as a correction, up to the phase's retries", async () => {
    const builder = scriptedMember("builder", [
      ok({ changed_files: ["missing.ts"] }),
      () => {
        writeFileSync(join(dir, "missing.ts"), "now it exists");
        return ok({ changed_files: ["missing.ts"] });
      },
    ]);
    const { run, recorder } = makeRun({ dir, git, members: { builder } });
    await run.phase(buildPhase(1), (ph) =>
      ph.call({ output: BuildOutput, prompt: "p", gates: [diffMatchesClaims] }),
    );

    expect(builder.asked[1]).toBe(
      "Your previous response failed validation:\n- missing.ts: claimed changed file does not exist\n\nFix these problems, then re-emit ONLY your Report JSON.",
    );
    expect(recorder.gates.map((g) => [g.gate, g.attempt, g.passed])).toEqual([
      ["diff_matches_claims", 1, false],
      ["diff_matches_claims", 2, true],
    ]);
    expect(recorder.gates[1]?.checks).toEqual([
      { item: "missing.ts", ok: true, note: "exists, 13B" },
    ]);
    expect(recorder.events.filter((e) => e.type.startsWith("gate_")).map((e) => e.type)).toEqual([
      "gate_fail",
      "gate_pass",
    ]);
    expect(recorder.phases.get("abc12345_01_build")).toMatchObject({
      attempt: 1,
      status: "success",
    });
  });

  it("fails the phase with GateFailure once retries run out", async () => {
    const builder = scriptedMember("builder", [ok({ artifacts: ["nope.md"] })]);
    const { run } = makeRun({ dir, git, members: { builder } });
    const error = await run
      .phase(buildPhase(0), (ph) =>
        ph.call({ output: PlanOutput, prompt: "p", gates: [artifactsExist] }),
      )
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GateFailure);
    expect((error as Error).message).toBe(
      "builder failed gates after 1 attempt(s):\n- nope.md: declared artifact does not exist",
    );
    expect(builder.asked).toHaveLength(1);
  });

  it("an envelope reporting status=fail fails the phase", async () => {
    const builder = scriptedMember("builder", [
      envelopeText({ status: "fail", summary: "could not" }),
    ]);
    const { run } = makeRun({ dir, git, members: { builder } });
    await expect(
      run.phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p" })),
    ).rejects.toThrow('builder reported status="fail": could not');
  });

  it("rolls back a write outside the agent's scope and fails with permission_breach", async () => {
    const reviewer = scriptedMember("reviewer", [
      () => {
        writeFileSync(
          join(dir, "tracked.ts"),
          "export const a = 'quietly fixed';\nexport const b = 1;\n",
        );
        return ok();
      },
    ]);
    const { run, recorder } = makeRun({ dir, git, members: { reviewer } });
    const error = await run
      .phase(
        { name: "review_1", kind: "agent", owner: "reviewer", description: "Rule on the build" },
        (ph) => ph.call({ output: GenericOutput, prompt: "p" }),
      )
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PermissionBreach);
    expect(readFileSync(join(dir, "tracked.ts"), "utf8")).toBe("export const a = 1;\n");
    expect(recorder.events.find((e) => e.name === "permission_breach")?.payload).toMatchObject({
      agent: "reviewer",
      writes: [],
    });
  });

  it("lets a read-only agent's tools write their own output, and never counts it as its work", async () => {
    const reviewer = scriptedMember("reviewer", [
      () => {
        mkdirSync(join(dir, ".playwright-mcp"), { recursive: true });
        writeFileSync(join(dir, ".playwright-mcp", "console-1.log"), "[ERROR] none");
        return ok();
      },
    ]);
    const { run } = makeRun({ dir, git, members: { reviewer } });
    await run.phase(
      { name: "review_1", kind: "agent", owner: "reviewer", description: "Rule on the build" },
      (ph) => ph.call({ output: GenericOutput, prompt: "p" }),
    );
    expect(run.touchedPaths).toEqual([]);
    expect(readFileSync(join(dir, ".playwright-mcp", "console-1.log"), "utf8")).toBe(
      "[ERROR] none",
    );
  });

  it("records the paths an agent legitimately touched", async () => {
    const planner = scriptedMember("planner", [
      () => {
        mkdirSync(join(dir, "specs"), { recursive: true });
        writeFileSync(join(dir, "specs", "abc12345_plan.md"), "# plan");
        return ok({ artifacts: ["specs/abc12345_plan.md"] });
      },
    ]);
    const { run, recorder } = makeRun({ dir, git, members: { planner } });
    await run.phase(
      { name: "plan", kind: "agent", owner: "planner", description: "Plan it" },
      (ph) => ph.call({ output: PlanOutput, prompt: "p", gates: [artifactsExist] }),
    );
    expect(run.touchedPaths).toEqual(["specs/abc12345_plan.md"]);
    expect(recorder.events.find((e) => e.name === "paths_touched")?.payload).toEqual({
      agent: "planner",
      paths: ["specs/abc12345_plan.md"],
    });
  });

  it("traces a tool call the moment it ends, with its real span, against the active phase", async () => {
    let runRef: ReturnType<typeof makeRun>["run"] | undefined;
    const builder = scriptedMember("builder", [
      () => {
        runRef?.onMemberUpdate("builder", {
          sessionUpdate: "tool_call",
          toolCallId: "t1",
          title: "Read tracked.ts",
          kind: "read",
          status: "in_progress",
          rawInput: { path: "tracked.ts" },
        });
        runRef?.onMemberUpdate("builder", {
          sessionUpdate: "tool_call_update",
          toolCallId: "t1",
          status: "completed",
        });
        runRef?.onMemberUpdate("builder", {
          sessionUpdate: "tool_call",
          toolCallId: "t2",
          title: "bash: sleep",
          kind: "execute",
          status: "in_progress",
        });
        return ok();
      },
    ]);
    const { run, recorder } = makeRun({ dir, git, members: { builder } });
    runRef = run;
    await run.phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p" }));

    const calls = recorder.events.filter((e) => e.type === "tool_call");
    expect(calls.map((c) => [c.name, c.payload?.ok, c.phase_id])).toEqual([
      ["Read tracked.ts", true, "abc12345_01_build"],
      // left open when the turn ended: closed, outcome unknown
      ["bash: sleep", false, "abc12345_01_build"],
    ]);
    expect(calls[0]?.payload).toMatchObject({
      tool: "read",
      args: { path: "tracked.ts" },
      agent: "builder",
    });
    expect(calls[0]?.ended_at).toEqual(expect.any(String));
  });

  it("a cancelled turn raises CancelledError", async () => {
    const builder = scriptedMember("builder", [reply("", { stopReason: "cancelled" })]);
    const { run } = makeRun({ dir, git, members: { builder } });
    await expect(
      run.phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p" })),
    ).rejects.toBeInstanceOf(CancelledError);
  });

  it("a send that outlives timeoutMs cancels the member and throws AgentTimeoutError", async () => {
    let cancelled = 0;
    let release: (() => void) | undefined;
    const builder = {
      ...scriptedMember("builder", []),
      // A turn that only ends when it is cancelled, like a hung agent
      ask: () =>
        new Promise<ReturnType<typeof reply>>((resolve) => {
          release = () => resolve(reply("", { stopReason: "cancelled" }));
        }),
      cancel: async () => {
        cancelled++;
        release?.();
      },
    };
    const { run } = makeRun({ dir, git, members: { builder } });
    const error = await run
      .phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p", timeoutMs: 50 }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentTimeoutError);
    expect((error as Error).message).toBe("builder didn't answer within 50ms");
    expect(cancelled).toBe(1);
  });

  it("a timeout on a member that never started is a timeout, not a blocked bridge", async () => {
    const builder = {
      ...scriptedMember("builder", []),
      started: false,
      ask: () => new Promise<never>(() => {}),
    };
    const { run } = makeRun({ dir, git, members: { builder } });
    await expect(
      run.phase(buildPhase(), (ph) =>
        ph.call({ output: GenericOutput, prompt: "p", timeoutMs: 20 }),
      ),
    ).rejects.toBeInstanceOf(AgentTimeoutError);
  });

  it("an answer within timeoutMs is used as usual", async () => {
    const builder = scriptedMember("builder", [ok()]);
    const { run } = makeRun({ dir, git, members: { builder } });
    const envelope = await run.phase(buildPhase(), (ph) =>
      ph.call({ output: GenericOutput, prompt: "p", timeoutMs: 5000 }),
    );
    expect(envelope.summary).toBe("did it");
  });

  it("an agent whose bridge never answered blocks the stage: the user has to act", async () => {
    const builder = {
      ...scriptedMember("builder", []),
      started: false,
      ask: async () => {
        throw new Error("connect ECONNREFUSED 127.0.0.1:3003");
      },
    };
    const { run, recorder } = makeRun({ dir, git, members: { builder } });
    const error = await run
      .phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p" }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BlockedError);
    expect((error as Error).message).toBe(
      "builder: can't reach claude at ws://localhost:3003/message (connect ECONNREFUSED 127.0.0.1:3003) -- start its bridge, then retry",
    );
    expect(run.phases[0]?.outcome).toBe("blocked");
    expect(recorder.phases.get("abc12345_01_build")?.status).toBe("fail");
  });

  it("an agent that connected and then failed is an ordinary failure, not blocked", async () => {
    const builder = {
      ...scriptedMember("builder", []),
      started: true,
      ask: async () => {
        throw new Error("prompt rejected");
      },
    };
    const { run } = makeRun({ dir, git, members: { builder } });
    await expect(
      run.phase(buildPhase(), (ph) => ph.call({ output: GenericOutput, prompt: "p" })),
    ).rejects.toThrow("prompt rejected");
    expect(run.phases[0]?.outcome).toBeUndefined();
  });

  it("reports what the stage is doing as one-line activity", async () => {
    const lines: string[] = [];
    const builder = scriptedMember("builder", [
      "not json",
      ok({ changed_files: ["missing.ts"] }),
      () => {
        writeFileSync(join(dir, "missing.ts"), "x");
        return ok({ changed_files: ["missing.ts"] });
      },
    ]);
    const { run } = makeRun({
      dir,
      git,
      members: { builder },
      onActivity: (_p, line) => lines.push(line),
    });
    await run.phase(buildPhase(1), (ph) =>
      ph.call({ output: BuildOutput, prompt: "p", gates: [diffMatchesClaims] }),
    );
    expect(lines).toEqual([
      "builder on claude",
      "fixing JSON reply 1/2",
      "gate diff_matches_claims ✗ → attempt 2/2",
    ]);
  });
});
