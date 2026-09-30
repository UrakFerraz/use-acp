import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import type { NotificationEvent } from "../../src/state/types.js";
import { TEAMMATE_META_KEY, teammateStates, textTail } from "./teammates.js";

let seq = 0;
function event(update: SessionUpdate): NotificationEvent {
  seq += 1;
  return {
    id: `n${seq}`,
    timestamp: seq,
    type: "session_notification",
    data: { sessionId: "s1", update },
  };
}

const meta = (memberId: string, name: string, extra: Record<string, unknown> = {}) => ({
  _meta: { [TEAMMATE_META_KEY]: { memberId, memberName: name, ...extra } },
});

const started = (id: string, name: string, task: string) =>
  event({
    sessionUpdate: "tool_call",
    toolCallId: `c-${id}`,
    title: `${name}: ${task}`,
    status: "in_progress",
    ...meta(id, name, { task }),
  } as SessionUpdate);

const delta = (id: string, name: string, text: string) =>
  event({
    sessionUpdate: "tool_call_update",
    toolCallId: `c-${id}`,
    ...meta(id, name, { delta: text }),
  } as SessionUpdate);

const ranTool = (id: string, name: string, tool: string) =>
  event({
    sessionUpdate: "tool_call_update",
    toolCallId: `c-${id}`,
    ...meta(id, name, { tool }),
  } as SessionUpdate);

const finished = (id: string, name: string, text: string, status = "completed") =>
  event({
    sessionUpdate: "tool_call_update",
    toolCallId: `c-${id}`,
    status,
    content: [{ type: "content", content: { type: "text", text } }],
    ...meta(id, name),
  } as SessionUpdate);

describe("teammateStates", () => {
  it("builds one teammate from its stream, in the order they started", () => {
    const states = teammateStates([
      started("geo-technical", "GEO Technical", "Audit example.com"),
      started("geo-schema", "GEO Schema", "Check schema"),
      delta("geo-technical", "GEO Technical", "Fetching "),
      ranTool("geo-technical", "GEO Technical", "WebFetch: https://example.com"),
      delta("geo-technical", "GEO Technical", "the homepage."),
    ]);

    expect(states.map((s) => s.memberId)).toEqual(["geo-technical", "geo-schema"]);
    expect(states[0]).toMatchObject({
      name: "GEO Technical",
      status: "working",
      task: "Audit example.com",
      text: "Fetching the homepage.",
      tools: ["WebFetch: https://example.com"],
    });
  });

  it("follows a teammate to completion, keeping its filed answer", () => {
    const [state] = teammateStates([
      started("a", "A", "task"),
      delta("a", "A", "live text"),
      finished("a", "A", "Technical GEO score: 73/100"),
    ]);
    expect(state).toMatchObject({
      status: "completed",
      text: "live text",
      finalText: "Technical GEO score: 73/100",
    });
  });

  it("marks a teammate that could not finish", () => {
    const [state] = teammateStates([
      started("a", "A", "task"),
      finished("a", "A", "hit its session limit", "failed"),
    ]);
    expect(state?.status).toBe("failed");
    expect(state?.finalText).toBe("hit its session limit");
  });

  it("shows a reopened session's teammates, which have no live deltas left", () => {
    const [state] = teammateStates([started("a", "A", "task"), finished("a", "A", "the answer")]);
    expect(state).toMatchObject({ status: "completed", text: "", finalText: "the answer" });
  });

  it("ignores the supervisor's own work, so the panel stays teammates only", () => {
    const supervisorCall = event({
      sessionUpdate: "tool_call",
      toolCallId: "sup-1",
      title: "read_file: /notes/a.md",
      status: "in_progress",
    } as SessionUpdate);
    const chat = event({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Delegating now" },
    } as SessionUpdate);

    expect(teammateStates([supervisorCall, chat])).toEqual([]);
    expect(teammateStates([supervisorCall, started("a", "A", "t"), chat])).toHaveLength(1);
  });

  it("ignores everything that is not a session notification", () => {
    const error: NotificationEvent = {
      id: "e1",
      timestamp: 1,
      type: "error",
      data: new Error("boom"),
    };
    expect(teammateStates([error])).toEqual([]);
  });
});

describe("textTail", () => {
  it("keeps the last lines and drops the blank ones", () => {
    expect(textTail("a\n\nb\nc", 2)).toBe("b\nc");
    expect(textTail("", 3)).toBe("");
  });
});

describe("live updates and the timeline", () => {
  it("keeps a streaming teammate 'working' until it finishes", () => {
    // The bridge marks deltas in_progress; the timeline reads the last update's status
    const streaming = event({
      sessionUpdate: "tool_call_update",
      toolCallId: "c-a",
      status: "in_progress",
      ...meta("a", "A", { delta: "thinking" }),
    } as SessionUpdate);
    const [state] = teammateStates([started("a", "A", "t"), streaming]);
    expect(state?.status).toBe("working");
    expect(
      teammateStates([started("a", "A", "t"), streaming, finished("a", "A", "done")])[0]?.status,
    ).toBe("completed");
  });
});

describe("teammate durations", () => {
  it("measures from a teammate's first update to its terminal status", () => {
    const states = teammateStates([
      started("a", "Alpha", "audit"),
      delta("a", "Alpha", "working"),
      finished("a", "Alpha", "done"),
    ]);
    // the fixture stamps each event with an incrementing timestamp
    expect(states[0]?.durationMs).toBe(2);
    expect(states[0]?.endedAt).toBeDefined();
  });

  it("leaves a teammate still working without a duration", () => {
    const states = teammateStates([started("b", "Beta", "audit"), delta("b", "Beta", "…")]);
    expect(states[0]?.durationMs).toBeUndefined();
    expect(states[0]?.endedAt).toBeUndefined();
  });

  it("keeps the first terminal update's time, not a later one", () => {
    const states = teammateStates([
      started("c", "Gamma", "audit"),
      finished("c", "Gamma", "done"),
      finished("c", "Gamma", "done again"),
    ]);
    expect(states[0]?.durationMs).toBe(1);
  });

  it("never reopens a finished teammate when a late in_progress arrives", () => {
    const lateProgress = event({
      sessionUpdate: "tool_call_update",
      toolCallId: "c-a",
      status: "in_progress",
      ...meta("a", "A", { delta: "late" }),
    } as SessionUpdate);
    const [state] = teammateStates([
      started("a", "A", "t"),
      finished("a", "A", "done"),
      lateProgress,
    ]);
    expect(state?.status).toBe("completed");
  });

  it("maps cancelled and blocked failure outcomes to their teammate status", () => {
    const cancelledUpdate = event({
      sessionUpdate: "tool_call_update",
      toolCallId: "c-a",
      status: "failed",
      ...meta("a", "A", { outcome: "cancelled" }),
      content: [{ type: "content", content: { type: "text", text: "interrupted" } }],
    } as SessionUpdate);
    const [cancelledState] = teammateStates([started("a", "A", "t"), cancelledUpdate]);
    expect(cancelledState?.status).toBe("cancelled");
    expect(cancelledState?.finalText).toBe("interrupted");

    const blockedUpdate = event({
      sessionUpdate: "tool_call_update",
      toolCallId: "c-b",
      status: "failed",
      ...meta("b", "B", { outcome: "blocked" }),
      content: [{ type: "content", content: { type: "text", text: "start the bridge" } }],
    } as SessionUpdate);
    const [blockedState] = teammateStates([started("b", "B", "t"), blockedUpdate]);
    expect(blockedState?.status).toBe("blocked");
    expect(blockedState?.finalText).toBe("start the bridge");
  });

  it("stores attempt and retries from teammate meta and factory meta", () => {
    const retrying = event({
      sessionUpdate: "tool_call_update",
      toolCallId: "c-a",
      status: "in_progress",
      ...meta("a", "A", { attempt: 2, retries: 3 }),
    } as SessionUpdate);
    const [state] = teammateStates([started("a", "A", "t"), retrying]);
    expect(state).toMatchObject({ attempt: 2, retries: 3 });
  });

  it("uses explicit TIMING_META_KEY duration when provided on terminal update", () => {
    const withTiming = event({
      sessionUpdate: "tool_call_update",
      toolCallId: "c-a",
      status: "completed",
      _meta: {
        [TEAMMATE_META_KEY]: { memberId: "a", memberName: "A" },
        "use-acp/timing": { durationMs: 4500 },
      },
    } as SessionUpdate);
    const [state] = teammateStates([started("a", "A", "t"), withTiming]);
    expect(state?.durationMs).toBe(4500);
  });
});
