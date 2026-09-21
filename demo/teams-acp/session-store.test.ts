import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEAMMATE_META_KEY, teammateStates } from "../lib/teammates.ts";
import {
  fromStoredMessages,
  listSessionRecords,
  parseEvents,
  SessionStore,
  sessionInfo,
  sessionTitle,
  toStoredMessages,
} from "./session-store.ts";

let workspace: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "teams-store-"));
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

describe("sessionTitle", () => {
  it("names a session after the first thing asked, on one line", () => {
    expect(sessionTitle("  Audit  https://example.com\nfor GEO ")).toBe(
      "Audit https://example.com for GEO",
    );
    expect(sessionTitle("x".repeat(100))).toHaveLength(80);
    expect(sessionTitle("   ")).toBe("");
  });
});

describe("parseEvents", () => {
  it("survives the half-written line a killed process leaves", () => {
    const text = `{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"hi"}}\n{"sessionUpdate":"agent_mess`;
    expect(parseEvents(text)).toHaveLength(1);
    expect(parseEvents("")).toEqual([]);
  });
});

describe("messages", () => {
  it("round-trips the supervisor's conversation", () => {
    const messages = [new HumanMessage("audit example.com"), new AIMessage("on it")];
    const restored = fromStoredMessages(toStoredMessages(messages));
    expect(restored.map((m) => m.content)).toEqual(["audit example.com", "on it"]);
    expect(restored.map((m) => m.getType())).toEqual(["human", "ai"]);
  });
});

describe("SessionStore", () => {
  it("writes a session that can be reopened with its history", () => {
    const store = SessionStore.create(workspace, "s1", "pair");
    store.saveRecord({ title: "Audit example.com" });
    store.appendEvent({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "working" },
    } as SessionUpdate);
    store.saveMessages([new HumanMessage("audit"), new AIMessage("done")]);

    const reopened = SessionStore.open(workspace, "s1");
    expect(reopened?.record).toMatchObject({
      id: "s1",
      teamId: "pair",
      title: "Audit example.com",
    });
    expect(reopened?.events()).toHaveLength(1);
    expect(reopened?.messages().map((m) => m.content)).toEqual(["audit", "done"]);
  });

  it("returns nothing for a session that was never stored", () => {
    expect(SessionStore.open(workspace, "missing")).toBeUndefined();
  });

  it("keeps a corrupt message file from taking the session with it", () => {
    const store = SessionStore.create(workspace, "s1", "pair");
    writeFileSync(join(store.dir, "messages.json"), "{not json");
    expect(store.messages()).toEqual([]);
  });

  it("bumps updatedAt on every save, so listing shows the newest first", () => {
    const first = SessionStore.create(workspace, "s1", "pair");
    first.saveRecord({ title: "older" });
    const second = SessionStore.create(workspace, "s2", "pair");
    second.saveRecord({ title: "newer", updatedAt: "2099-01-01T00:00:00.000Z" });
    // saveRecord always stamps the current time, so force the order through the file
    const path = join(second.dir, "session.json");
    const record = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...record, updatedAt: "2099-01-01T00:00:00.000Z" }));

    expect(listSessionRecords(workspace).map((r) => r.id)).toEqual(["s2", "s1"]);
  });

  it("lists nothing when the workspace has no sessions", () => {
    expect(listSessionRecords(join(workspace, "nope"))).toEqual([]);
  });
});

describe("sessions and the folders they work in", () => {
  const titled = (stateRoot: string, id: string, folder?: string) => {
    const store = SessionStore.create(stateRoot, id, "pair", folder);
    store.saveRecord({ title: id });
    return store;
  };

  it("records the folder a session works in, separately from where it is stored", () => {
    const project = join(workspace, "project");
    const store = titled(workspace, "s1", project);
    expect(store.record.workspace).toBe(project);
    // The files are under the state root, not inside the project
    expect(store.dir).toBe(join(workspace, ".teams", "s1"));
    expect(SessionStore.open(workspace, "s1")?.record.workspace).toBe(project);
  });

  it("without a folder, a session works where it is stored, as before", () => {
    expect(titled(workspace, "s1").record.workspace).toBe(workspace);
  });

  it("lists only the sessions that worked in the requested folder", () => {
    titled(workspace, "in-a", "/projects/a");
    titled(workspace, "in-b", "/projects/b");
    titled(workspace, "also-a", "/projects/a");

    expect(
      listSessionRecords(workspace, "/projects/a")
        .map((r) => r.id)
        .sort(),
    ).toEqual(["also-a", "in-a"]);
    expect(listSessionRecords(workspace, "/projects/b").map((r) => r.id)).toEqual(["in-b"]);
    expect(listSessionRecords(workspace, "/projects/none")).toEqual([]);
  });

  it("lists everything when no folder is asked for", () => {
    titled(workspace, "in-a", "/projects/a");
    titled(workspace, "in-b", "/projects/b");
    expect(listSessionRecords(workspace)).toHaveLength(2);
  });

  it("compares folders as normalised paths, so a trailing slash or dots do not hide a session", () => {
    titled(workspace, "s1", "/projects/a");
    expect(listSessionRecords(workspace, "/projects/a/")).toHaveLength(1);
    expect(listSessionRecords(workspace, "/projects/x/../a")).toHaveLength(1);
  });

  it("a record from before the split lists under the workspace it was created in", () => {
    // It has always stored workspace = the launch workspace, which is where it worked
    titled(workspace, "old");
    expect(listSessionRecords(workspace, workspace).map((r) => r.id)).toEqual(["old"]);
    expect(listSessionRecords(workspace, "/somewhere/else")).toEqual([]);
  });
});

describe("sessionInfo", () => {
  it("describes a stored session for the client's list", () => {
    const store = SessionStore.create(workspace, "s1", "pair");
    store.saveRecord({ title: "Audit example.com" });
    expect(sessionInfo(store.record, workspace)).toMatchObject({
      sessionId: "s1",
      cwd: workspace,
      title: "Audit example.com",
    });
    expect(sessionInfo({ ...store.record, title: undefined }, workspace).title).toBe(
      "Untitled team session",
    );
  });
});

describe("replaying a recorded session", () => {
  it("rebuilds the teammates panel from the log alone", () => {
    const store = SessionStore.create(workspace, "s1", "geo-audit");
    const meta = (extra: Record<string, unknown>) => ({
      _meta: {
        [TEAMMATE_META_KEY]: { memberId: "geo-technical", memberName: "GEO Technical", ...extra },
      },
    });
    store.appendEvent({
      sessionUpdate: "tool_call",
      toolCallId: "c1",
      title: "GEO Technical: audit",
      status: "in_progress",
      ...meta({ task: "audit" }),
    } as SessionUpdate);
    store.appendEvent({
      sessionUpdate: "tool_call_update",
      toolCallId: "c1",
      status: "in_progress",
      ...meta({ delta: "checking robots.txt" }),
    } as SessionUpdate);
    store.appendEvent({
      sessionUpdate: "tool_call_update",
      toolCallId: "c1",
      status: "completed",
      content: [
        { type: "content", content: { type: "text", text: "Technical GEO score: 73/100" } },
      ],
      ...meta({}),
    } as SessionUpdate);

    // What loadSession replays is what the demo's panel is built from
    const notifications = SessionStore.open(workspace, "s1")
      ?.events()
      .map((update, index) => ({
        id: `n${index}`,
        timestamp: index,
        type: "session_notification" as const,
        data: { sessionId: "s1", update },
      }));
    const [teammate] = teammateStates(notifications ?? []);
    expect(teammate).toMatchObject({
      name: "GEO Technical",
      status: "completed",
      task: "audit",
      text: "checking robots.txt",
      finalText: "Technical GEO score: 73/100",
    });
  });
});
