import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { teammateStates } from "../lib/teammates.ts";
import type { PlannedPhase } from "./adw-catalog.ts";
import { gateCorrectionPrompt, jsonFixPrompt } from "./agents.ts";
import {
  createActivityThrottle,
  interruptedUpdate,
  openStages,
  phaseToolCall,
  planEntries,
  type RunLine,
  stageUpdate,
  startLine,
  summaryLine,
} from "./progress.ts";

const PLANNED: PlannedPhase[] = [
  { name: "request", kind: "engineer", owner: "engineer" },
  { name: "plan", kind: "agent", owner: "planner" },
  { name: "build", kind: "agent", owner: "builder" },
  { name: "test_1", kind: "code", owner: "quality" },
  { name: "fix_1", kind: "agent", owner: "builder", optional: true },
  { name: "test_2", kind: "code", owner: "quality", optional: true, certainAfter: "fix_1" },
  { name: "commit", kind: "code", owner: "git" },
];

describe("planEntries", () => {
  it("before anything runs, is the certain path, all pending", () => {
    expect(planEntries(PLANNED, [])).toEqual([
      { content: "request", priority: "low", status: "pending" },
      { content: "plan", priority: "medium", status: "pending" },
      { content: "build", priority: "medium", status: "pending" },
      { content: "test_1", priority: "medium", status: "pending" },
      { content: "commit", priority: "medium", status: "pending" },
    ]);
  });

  it("lists what ran, in order, then what is still to come", () => {
    const entries = planEntries(PLANNED, [
      { name: "request", kind: "engineer", status: "success" },
      { name: "plan", kind: "agent", status: "success" },
      { name: "build", kind: "agent", status: "success" },
      { name: "test_1", kind: "code", status: "success" },
      { name: "fix_1", kind: "agent", status: "running" },
    ]);
    expect(entries.map((e) => `${e.content}:${e.status}`)).toEqual([
      "request:completed",
      "plan:completed",
      "build:completed",
      "test_1:completed",
      "fix_1:in_progress",
      "test_2:pending",
      "commit:pending",
    ]);
  });

  it("renders a failed phase as completed with a [failed: ...] suffix", () => {
    const entries = planEntries(PLANNED, [
      { name: "request", kind: "engineer", status: "success" },
      { name: "plan", kind: "agent", status: "fail", error: "gate failed" },
    ]);
    expect(entries[1]).toEqual({
      content: "plan [failed: gate failed]",
      priority: "medium",
      status: "completed",
    });
  });
});

const BUILD = {
  phaseId: "abc123_02_build",
  name: "build",
  kind: "agent",
  owner: "builder",
} as const;

describe("phaseToolCall", () => {
  it("builds a tool_call id from adwId:phaseId, titled with the agent, builder -> edit", () => {
    expect(phaseToolCall("abc123", BUILD)).toMatchObject({
      sessionUpdate: "tool_call",
      toolCallId: "abc123:abc123_02_build",
      title: "build (builder)",
      kind: "edit",
      status: "in_progress",
    });
  });

  it("maps other agents to think, code phases to execute, the request to other", () => {
    const kind = (phase: Parameters<typeof phaseToolCall>[1]) =>
      (phaseToolCall("a", phase) as { kind: string }).kind;
    expect(kind({ ...BUILD, owner: "planner" })).toBe("think");
    expect(kind({ phaseId: "a_03", name: "test_1", kind: "code", owner: "quality" })).toBe(
      "execute",
    );
    expect(kind({ phaseId: "a_01", name: "request", kind: "engineer", owner: "dan" })).toBe(
      "other",
    );
  });

  it("keys the teammates entry by phase, with the same name the card was opened under", () => {
    const meta = (phaseToolCall("a", BUILD) as { _meta: Record<string, unknown> })._meta;
    expect(meta["use-acp/teammate"]).toMatchObject({
      memberId: BUILD.phaseId,
      memberName: "build (builder)",
    });
    expect(meta["use-acp/factory"]).toMatchObject({ adwId: "a", phaseId: BUILD.phaseId });
  });
});

describe("stageUpdate: the closing update the teammates panel can read", () => {
  it("carries BOTH metas, so a finished stage stops reading 'working'", () => {
    const opening = {
      type: "session_notification",
      timestamp: 1000,
      data: { update: phaseToolCall("a", BUILD) },
    };
    const closing = {
      type: "session_notification",
      timestamp: 4200,
      data: { update: stageUpdate("a", BUILD, { status: "completed", summary: "Added /health" }) },
    };
    const [card] = teammateStates([opening, closing] as never);
    expect(card).toMatchObject({
      status: "completed",
      durationMs: 3200,
      finalText: "Added /health",
      name: "build (builder)",
    });
  });

  it("puts the activity line on in-progress updates only, as the card's live tool line", () => {
    const live = stageUpdate("a", BUILD, {
      status: "in_progress",
      activity: "bash: pnpm test",
    }) as {
      _meta: Record<string, Record<string, unknown>>;
    };
    expect(live._meta["use-acp/teammate"]?.tool).toBe("bash: pnpm test");
    const done = stageUpdate("a", BUILD, { status: "completed", activity: "ignored" }) as {
      _meta: Record<string, Record<string, unknown>>;
    };
    expect(done._meta["use-acp/teammate"]?.tool).toBeUndefined();
  });

  it("marks why a failed stage failed: cancelled, or the user must act", () => {
    const failed = stageUpdate("a", BUILD, {
      status: "failed",
      outcome: "blocked",
      summary: "start the bridge",
    });
    expect((failed as { status: string }).status).toBe("failed");
    expect(
      (failed as { _meta: Record<string, Record<string, unknown>> })._meta["use-acp/teammate"]
        ?.outcome,
    ).toBe("blocked");
  });

  it("carries the stage's duration on the closing update, for the chat's tool card", () => {
    const done = stageUpdate("a", BUILD, { status: "completed", durationMs: 4200 }) as {
      _meta: Record<string, Record<string, unknown>>;
    };
    expect(done._meta["use-acp/timing"]).toEqual({ durationMs: 4200 });
    const live = stageUpdate("a", BUILD, { status: "in_progress", durationMs: 1 }) as {
      _meta: Record<string, unknown>;
    };
    expect(live._meta["use-acp/timing"]).toBeUndefined();
  });

  it("carries the retry count, so a retrying card can say so", () => {
    const update = stageUpdate(
      "a",
      { ...BUILD, attempt: 1, retries: 2 },
      { status: "in_progress", activity: "x" },
    );
    expect(
      (update as { _meta: Record<string, Record<string, unknown>> })._meta["use-acp/teammate"],
    ).toMatchObject({ attempt: 1, retries: 2 });
  });
});

describe("openStages", () => {
  it("finds stages a log opened and never closed, and closes them as interrupted", () => {
    const log = [
      phaseToolCall("a", BUILD),
      phaseToolCall("a", {
        phaseId: "a_03_test_1",
        name: "test_1",
        kind: "code",
        owner: "quality",
      }),
      stageUpdate("a", BUILD, { status: "completed" }),
    ];
    const open = openStages(log);
    expect(open).toEqual([
      { toolCallId: "a:a_03_test_1", adwId: "a", phaseId: "a_03_test_1", name: "test_1" },
    ]);
    const closing = interruptedUpdate(open[0] as (typeof open)[number]);
    expect(openStages([...log, closing])).toEqual([]);
    const [card] = teammateStates(
      [...log.slice(1, 2), closing].map((update, i) => ({
        type: "session_notification",
        timestamp: i * 1000,
        data: { update },
      })) as never,
    );
    expect(card).toMatchObject({ status: "cancelled", finalText: "interrupted" });
    // the log never heard from the stage after it opened: no made-up duration
    expect(card?.durationMs).toBeUndefined();
  });

  it("measures an interrupted stage from its opening to the last thing the log heard", () => {
    const at = (update: ReturnType<typeof phaseToolCall>, t: number) => ({
      ...update,
      _meta: { ...(update as { _meta: object })._meta, "use-acp/timing": { at: t } },
    });
    const log = [
      at(phaseToolCall("a", BUILD), 1_000),
      at(stageUpdate("a", BUILD, { status: "in_progress", activity: "bash" }), 7_500),
    ] as never;
    const [stage] = openStages(log);
    expect(stage?.durationMs).toBe(6_500);
    const closing = interruptedUpdate(stage as NonNullable<typeof stage>) as {
      _meta: Record<string, unknown>;
    };
    expect(closing._meta["use-acp/timing"]).toEqual({ durationMs: 6_500 });
  });

  it("leaves alone a run that is still going in another factory process", () => {
    const log = [
      phaseToolCall("live", BUILD),
      phaseToolCall("dead", { ...BUILD, phaseId: "dead_02_build" }),
    ];
    expect(openStages(log, "live").map((s) => s.adwId)).toEqual(["dead"]);
  });

  it("ignores updates that aren't factory stages", () => {
    expect(
      openStages([
        { sessionUpdate: "tool_call", toolCallId: "x", title: "x", status: "in_progress" },
      ]),
    ).toEqual([]);
  });
});

describe("createActivityThrottle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends the first line at once, then at most one per interval, the latest winning", () => {
    const sent: string[] = [];
    const throttle = createActivityThrottle((_id, line) => sent.push(line), 750);
    throttle.push("p", "one");
    throttle.push("p", "two");
    throttle.push("p", "three");
    expect(sent).toEqual(["one"]);
    vi.advanceTimersByTime(750);
    expect(sent).toEqual(["one", "three"]);
    vi.advanceTimersByTime(5000);
    expect(sent).toEqual(["one", "three"]);
  });

  it("keeps stages apart, and sends nothing after a stage is cleared", () => {
    const sent: string[] = [];
    const throttle = createActivityThrottle((id, line) => sent.push(`${id}:${line}`), 750);
    throttle.push("a", "a1");
    throttle.push("b", "b1");
    throttle.push("a", "a2");
    throttle.clear("a");
    vi.advanceTimersByTime(2000);
    expect(sent).toEqual(["a:a1", "b:b1"]);
  });
});

describe("the chat's one-line messages", () => {
  const base: RunLine = {
    adw: "Simple SDLC",
    adwId: "ab12cd34",
    adwKey: "simple_sdlc",
    status: "success",
    stages: 15,
    durationMs: 37_400,
    tokens: 106_000,
    cost: 0.1,
  };

  it("opens with a link to the run", () => {
    expect(startLine("Simple SDLC", "ab12cd34", "claude")).toBe(
      "▶ Simple SDLC · ab12cd34 · config claude · #/factory/ab12cd34",
    );
  });

  it("closes a good run in one line with what it cost", () => {
    expect(summaryLine(base)).toBe(
      "✅ Simple SDLC · ab12cd34 · 15 stages · 37.4s · 106k tok · $0.1000",
    );
    expect(summaryLine({ ...base, tokens: 0, cost: 0 })).toBe(
      "✅ Simple SDLC · ab12cd34 · 15 stages · 37.4s",
    );
  });

  it("names the failing stage and its first line of reason", () => {
    const line = summaryLine({
      ...base,
      status: "fail",
      failedStage: "test_3",
      reason: "boom\nmore detail",
    });
    expect(line).toBe("❌ Simple SDLC · ab12cd34 · failed at test_3: boom");
    expect(line).not.toContain("\n");
  });

  it("tells the user what to do when they must act, or when acceptance failed", () => {
    expect(
      summaryLine({
        ...base,
        status: "fail",
        blocked: true,
        failedStage: "plan",
        reason: "start its bridge",
      }),
    ).toBe("⚠ Simple SDLC · ab12cd34 · needs you: start its bridge -- then /simple_sdlc");
    expect(
      summaryLine({
        ...base,
        status: "fail",
        blocked: true,
        failedStage: "verdict",
        reason: "Adopt 2 sections first:\n- /ds_component Adopt `a`\n- /ds_component Adopt `b`",
      }),
    ).toBe(
      "⚠ Simple SDLC · ab12cd34 · needs you: Adopt 2 sections first: -- then /simple_sdlc\n- /ds_component Adopt `a`\n- /ds_component Adopt `b`",
    );
    const question = `Which page should this apply to? ${"(a) one option, ".repeat(12)}or (b) another?`;
    expect(
      summaryLine({
        ...base,
        status: "fail",
        blocked: true,
        failedStage: "verdict",
        reason: question,
      }),
    ).toBe(`⚠ Simple SDLC · ab12cd34 · needs you: ${question} -- then /simple_sdlc`);
    expect(
      summaryLine({
        ...base,
        status: "fail",
        reason: "the suite still failed after 3 fix attempt(s)",
      }),
    ).toBe(
      "❌ Simple SDLC · ab12cd34 · not accepted: the suite still failed after 3 fix attempt(s) -- retry with /simple_sdlc",
    );
  });

  it("reports a cancel briefly", () => {
    expect(summaryLine({ ...base, status: "cancelled", failedStage: "build" })).toBe(
      "⏹ Simple SDLC · ab12cd34 · cancelled at build",
    );
  });

  it("keeps the corrections agents are sent short, however long the failure was", () => {
    const huge = "x".repeat(5000);
    expect(jsonFixPrompt(huge, ["status", "summary"]).length).toBeLessThan(400);
    const gate = gateCorrectionPrompt(Array.from({ length: 40 }, () => huge));
    expect(gate.length).toBeLessThan(8 * 320 + 200);
    expect(gate).toContain("(+32 more)");
  });
});
