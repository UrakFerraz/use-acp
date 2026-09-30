import { describe, expect, it } from "vitest";
import type { PlannedPhase } from "./adw-catalog.ts";
import { phaseToolCall, planEntries, type RunSummary, summaryMarkdown } from "./progress.ts";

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

describe("phaseToolCall", () => {
  it("builds a tool_call id from adwId:phaseId, with builder -> edit kind", () => {
    const update = phaseToolCall(
      "abc123",
      { phaseId: "abc123_02_build", name: "build", kind: "agent", owner: "builder" },
      "Codex",
    );
    expect(update).toMatchObject({
      sessionUpdate: "tool_call",
      toolCallId: "abc123:abc123_02_build",
      title: "build (Codex)",
      kind: "edit",
      status: "in_progress",
    });
  });

  it("maps a non-builder agent role to think, and a code phase to execute", () => {
    const plan = phaseToolCall("a", {
      phaseId: "a_00_plan",
      name: "plan",
      kind: "agent",
      owner: "planner",
    });
    expect(plan).toMatchObject({ kind: "think" });

    const test = phaseToolCall("a", {
      phaseId: "a_03_test_1",
      name: "test_1",
      kind: "code",
      owner: "quality",
    });
    expect(test).toMatchObject({ kind: "execute" });
  });

  it("keys _meta with the phaseId so each phase gets its own teammates panel entry", () => {
    const update = phaseToolCall("a", {
      phaseId: "a_00_plan",
      name: "plan",
      kind: "agent",
      owner: "planner",
    });
    const meta = (update as { _meta?: Record<string, unknown> })._meta;
    expect(meta?.["use-acp/teammate"]).toMatchObject({ memberId: "a_00_plan" });
    expect(meta?.["use-acp/factory"]).toMatchObject({ adwId: "a", phaseId: "a_00_plan" });
  });
});

describe("summaryMarkdown", () => {
  it("summarizes a successful run's phases", () => {
    const run: RunSummary = {
      adwId: "abc",
      adw: "plan_build",
      status: "success",
      phases: [
        { name: "plan", status: "success" },
        { name: "build", status: "success" },
      ],
    };
    const md = summaryMarkdown(run);
    expect(md).toContain("finished successfully");
    expect(md).toContain("✅ `plan`");
    expect(md).toContain("✅ `build`");
  });

  it("includes the failure reason for a failed run", () => {
    const run: RunSummary = {
      adwId: "abc",
      adw: "build",
      status: "fail",
      reason: "gate exhausted",
      phases: [{ name: "build", status: "fail", error: "gate exhausted\nsecond line" }],
    };
    expect(summaryMarkdown(run)).toContain("failed: gate exhausted");
    expect(summaryMarkdown(run)).toContain("❌ `build`: gate exhausted");
    expect(summaryMarkdown(run)).not.toContain("second line");
  });

  it("reports a cancelled run distinctly", () => {
    const run: RunSummary = { adwId: "abc", adw: "scout", status: "cancelled", phases: [] };
    expect(summaryMarkdown(run)).toContain("was cancelled");
  });
});
