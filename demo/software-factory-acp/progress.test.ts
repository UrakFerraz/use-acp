import { describe, expect, it } from "vitest";
import type { PlannedPhase } from "./adw-catalog.ts";
import { phaseToolCall, planEntries, type RunSummary, summaryMarkdown } from "./progress.ts";

const PLANNED: PlannedPhase[] = [
  { name: "plan", kind: "agent", owner: "planner" },
  { name: "commit_plan", kind: "engineer" },
  { name: "build", kind: "agent", owner: "builder" },
];

describe("planEntries", () => {
  it("renders unattempted phases as pending", () => {
    const entries = planEntries(PLANNED, []);
    expect(entries).toEqual([
      { content: "plan", priority: "medium", status: "pending" },
      { content: "commit_plan", priority: "low", status: "pending" },
      { content: "build", priority: "medium", status: "pending" },
    ]);
  });

  it("renders a running phase as in_progress and a done one as completed", () => {
    const entries = planEntries(PLANNED, [
      { name: "plan", status: "success" },
      { name: "commit_plan", status: "running" },
    ]);
    expect(entries[0]).toMatchObject({ status: "completed" });
    expect(entries[1]).toMatchObject({ status: "in_progress" });
    expect(entries[2]).toMatchObject({ status: "pending" });
  });

  it("renders a failed phase as completed with a [failed: ...] suffix", () => {
    const entries = planEntries(PLANNED, [
      { name: "plan", status: "failed", error: "gate failed" },
    ]);
    expect(entries[0]).toEqual({
      content: "plan [failed: gate failed]",
      priority: "medium",
      status: "completed",
    });
  });

  it("renders a skipped phase as pending, marked [skipped]", () => {
    const entries = planEntries(PLANNED, [{ name: "commit_plan", status: "skipped" }]);
    expect(entries[1]).toEqual({
      content: "commit_plan [skipped]",
      priority: "low",
      status: "pending",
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

    const test = phaseToolCall("a", { phaseId: "a_03_test_1", name: "test_1", kind: "code" });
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
        { name: "plan", status: "success", summary: "wrote specs/x.md" },
        { name: "build", status: "success" },
      ],
    };
    const md = summaryMarkdown(run);
    expect(md).toContain("finished successfully");
    expect(md).toContain("✅ `plan`: wrote specs/x.md");
    expect(md).toContain("✅ `build`");
  });

  it("includes the failure reason for a failed run", () => {
    const run: RunSummary = {
      adwId: "abc",
      adw: "build",
      status: "fail",
      reason: "gate exhausted",
      phases: [{ name: "build", status: "failed" }],
    };
    expect(summaryMarkdown(run)).toContain("failed: gate exhausted");
    expect(summaryMarkdown(run)).toContain("❌ `build`");
  });

  it("reports a cancelled run distinctly", () => {
    const run: RunSummary = { adwId: "abc", adw: "scout", status: "cancelled", phases: [] };
    expect(summaryMarkdown(run)).toContain("was cancelled");
  });
});
