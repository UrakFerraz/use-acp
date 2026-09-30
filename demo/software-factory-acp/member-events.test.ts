import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import { ToolCallTracker } from "./member-events.ts";

function toolCall(
  id: string,
  title: string,
  rawInput?: unknown,
  status: "in_progress" | "completed" = "in_progress",
): SessionUpdate {
  return { sessionUpdate: "tool_call", toolCallId: id, title, kind: "read", status, rawInput };
}

function toolCallUpdate(
  id: string,
  status: "in_progress" | "completed" | "failed",
  text?: string,
): SessionUpdate {
  return {
    sessionUpdate: "tool_call_update",
    toolCallId: id,
    status,
    content: text ? [{ type: "content", content: { type: "text", text } }] : undefined,
  };
}

describe("ToolCallTracker", () => {
  it("returns the span the moment a terminal update closes it", () => {
    const tracker = new ToolCallTracker();
    expect(tracker.observe(toolCall("1", "Read file", { path: "a.ts" }), 100)).toBeUndefined();
    expect(tracker.observe(toolCallUpdate("1", "in_progress"), 150)).toBeUndefined();
    expect(tracker.observe(toolCallUpdate("1", "completed", "contents"), 200)).toEqual({
      label: "Read file",
      tool: "read",
      toolCallId: "1",
      args: { path: "a.ts" },
      resultSnippet: "contents",
      ok: true,
      startedAt: 100,
      endedAt: 200,
    });
    expect(tracker.openCount).toBe(0);
  });

  it("marks a failed call not ok", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCall("1", "bash"), 1);
    expect(tracker.observe(toolCallUpdate("1", "failed", "boom"), 2)).toMatchObject({ ok: false });
  });

  it("tracks concurrent calls by id", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCall("a", "A"), 1);
    tracker.observe(toolCall("b", "B"), 2);
    expect(tracker.observe(toolCallUpdate("b", "completed"), 3)?.label).toBe("B");
    expect(tracker.observe(toolCallUpdate("a", "completed"), 4)?.label).toBe("A");
  });

  it("closes a call that arrives already finished", () => {
    const tracker = new ToolCallTracker();
    expect(tracker.observe(toolCall("1", "Glob", undefined, "completed"), 5)).toMatchObject({
      ok: true,
      startedAt: 5,
      endedAt: 5,
    });
  });

  it("ignores an update for a call it never saw start", () => {
    expect(new ToolCallTracker().observe(toolCallUpdate("x", "completed"))).toBeUndefined();
  });

  it("flush force-closes open calls as not ok", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCall("1", "Read"), 10);
    expect(tracker.flush(20)).toEqual([
      expect.objectContaining({ toolCallId: "1", ok: false, startedAt: 10, endedAt: 20 }),
    ]);
    expect(tracker.flush()).toEqual([]);
  });
});
