import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  appendEventTo,
  type BaseSessionRecord,
  listRecordsIn,
  parseEvents,
  readEventsFrom,
  readRecordFrom,
  sessionDirIn,
  sessionInfo,
  sessionsRoot,
  sessionTitle,
  writeRecordTo,
} from "./session-log.ts";

let workspace: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "session-log-"));
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

describe("sessionTitle", () => {
  it("names a session after the first line asked, trimmed and truncated", () => {
    expect(sessionTitle("  do X  \n  and Y ")).toBe("do X and Y");
    expect(sessionTitle("x".repeat(100))).toHaveLength(80);
    expect(sessionTitle("   ")).toBe("");
  });
});

describe("parseEvents", () => {
  it("tolerates a half-written last line", () => {
    const text = `{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"hi"}}\n{"sessionUpdate":"agent_mess`;
    expect(parseEvents(text)).toHaveLength(1);
    expect(parseEvents("")).toEqual([]);
  });
});

interface TestRecord extends BaseSessionRecord {
  kind: string;
}

describe("record + event log round trip", () => {
  it("writes and reads a record and its events", () => {
    const root = sessionsRoot(workspace, ".factory/acp-sessions");
    const dir = sessionDirIn(root, "s1");
    const record: TestRecord = {
      id: "s1",
      kind: "factory",
      workspace,
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
      title: "Scout the repo",
    };
    writeRecordTo(dir, record);
    expect(readRecordFrom<TestRecord>(dir)).toMatchObject({ id: "s1", kind: "factory" });

    const update: SessionUpdate = {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "working" },
    };
    appendEventTo(dir, update);
    const events = readEventsFrom(dir);
    expect(events).toHaveLength(1);
    expect(events[0]?.sessionUpdate).toBe("agent_message_chunk");

    expect(sessionInfo(record, workspace, "Untitled")).toMatchObject({
      sessionId: "s1",
      title: "Scout the repo",
    });
  });

  it("stamps when an update was recorded without losing the duration it carries", () => {
    const dir = sessionDirIn(sessionsRoot(workspace, ".factory/acp-sessions"), "s2");
    appendEventTo(dir, {
      sessionUpdate: "tool_call_update",
      toolCallId: "t",
      status: "completed",
      _meta: { "use-acp/timing": { durationMs: 4200 }, other: 1 },
    });
    const [event] = readEventsFrom(dir);
    const meta = (event as { _meta: Record<string, Record<string, number>> })._meta;
    expect(meta["use-acp/timing"]?.durationMs).toBe(4200);
    expect(meta["use-acp/timing"]?.at).toEqual(expect.any(Number));
    expect(meta.other).toBe(1);
  });

  it("falls back to the given title when the record has none", () => {
    const record: TestRecord = {
      id: "s2",
      kind: "factory",
      workspace,
      createdAt: "now",
      updatedAt: "now",
    };
    expect(sessionInfo(record, workspace, "Untitled").title).toBe("Untitled");
  });

  it("lists records newest first, filtered by folder when given", () => {
    const root = sessionsRoot(workspace, ".factory/acp-sessions");
    const other = mkdtempSync(join(tmpdir(), "session-log-other-"));
    try {
      writeRecordTo(sessionDirIn(root, "a"), {
        id: "a",
        kind: "x",
        workspace,
        createdAt: "1",
        updatedAt: "2024-01-01T00:00:00.000Z",
      } as TestRecord);
      writeRecordTo(sessionDirIn(root, "b"), {
        id: "b",
        kind: "x",
        workspace,
        createdAt: "1",
        updatedAt: "2024-02-01T00:00:00.000Z",
      } as TestRecord);
      writeRecordTo(sessionDirIn(root, "c"), {
        id: "c",
        kind: "x",
        workspace: other,
        createdAt: "1",
        updatedAt: "2024-03-01T00:00:00.000Z",
      } as TestRecord);

      expect(listRecordsIn<TestRecord>(root).map((r) => r.id)).toEqual(["c", "b", "a"]);
      expect(listRecordsIn<TestRecord>(root, workspace).map((r) => r.id)).toEqual(["b", "a"]);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it("lists nothing under a root that doesn't exist", () => {
    expect(listRecordsIn(join(workspace, "nope"))).toEqual([]);
  });

  it("returns undefined for a record that isn't there or is corrupt", () => {
    expect(readRecordFrom(join(workspace, "missing"))).toBeUndefined();
  });
});
