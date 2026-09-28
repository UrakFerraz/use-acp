import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import { ToolCallTracker } from "./member-events.ts";

function toolCall(id: string, title: string, rawInput?: unknown): SessionUpdate {
  return { sessionUpdate: "tool_call", toolCallId: id, title, status: "in_progress", rawInput };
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
  it("pairs a tool_call with its completed tool_call_update into one span", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCall("1", "Read file", { path: "a.ts" }), 100);
    expect(tracker.drain()).toEqual([]); // not finished yet

    tracker.observe(toolCallUpdate("1", "completed", "contents"), 200);
    const spans = tracker.drain();
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({
      label: "Read file",
      toolCallId: "1",
      args: { path: "a.ts" },
      resultSnippet: "contents",
      ok: true,
      startedAt: 100,
      endedAt: 200,
    });
  });

  it("marks a failed tool_call_update as ok: false", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCall("1", "Run tests"), 0);
    tracker.observe(toolCallUpdate("1", "failed", "boom"), 10);
    expect(tracker.drain()[0]).toMatchObject({ ok: false, resultSnippet: "boom" });
  });

  it("ignores an in_progress update: the call is still open", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCall("1", "Working"), 0);
    tracker.observe(toolCallUpdate("1", "in_progress"), 5);
    expect(tracker.drain()).toEqual([]);
  });

  it("ignores an update for a call it never saw start", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCallUpdate("ghost", "completed"), 0);
    expect(tracker.drain()).toEqual([]);
  });

  it("tracks multiple concurrent calls independently", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCall("1", "A"), 0);
    tracker.observe(toolCall("2", "B"), 1);
    tracker.observe(toolCallUpdate("2", "completed"), 5);
    tracker.observe(toolCallUpdate("1", "completed"), 6);
    const spans = tracker.drain();
    expect(spans.map((s) => s.toolCallId)).toEqual(["2", "1"]);
  });

  it("flush() force-closes still-open spans as not ok, and returns everything finished", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCall("1", "Finished already"), 0);
    tracker.observe(toolCallUpdate("1", "completed", "done"), 1);
    tracker.observe(toolCall("2", "Never finishes"), 2);

    const spans = tracker.flush(99);
    expect(spans).toHaveLength(2);
    const open = spans.find((s) => s.toolCallId === "2");
    expect(open).toMatchObject({ ok: false, endedAt: 99, resultSnippet: "" });
  });

  it("drain() clears finished spans so a second call returns nothing new", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCall("1", "A"), 0);
    tracker.observe(toolCallUpdate("1", "completed"), 1);
    expect(tracker.drain()).toHaveLength(1);
    expect(tracker.drain()).toHaveLength(0);
  });

  it("peek() reads finished spans without clearing them", () => {
    const tracker = new ToolCallTracker();
    tracker.observe(toolCall("1", "A"), 0);
    tracker.observe(toolCallUpdate("1", "completed"), 1);
    expect(tracker.peek()).toHaveLength(1);
    expect(tracker.peek()).toHaveLength(1);
    expect(tracker.drain()).toHaveLength(1);
  });

  it("ignores non tool-call updates entirely", () => {
    const tracker = new ToolCallTracker();
    tracker.observe({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "hi" },
    });
    expect(tracker.drain()).toEqual([]);
  });
});
