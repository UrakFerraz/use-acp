import { beforeEach, describe, expect, it } from "vitest";
import { SessionRegistry } from "./sessions.ts";

describe("SessionRegistry", () => {
  let sessions: SessionRegistry;

  beforeEach(() => {
    sessions = new SessionRegistry(":memory:");
  });

  it("mints a unique, unguessable id", () => {
    const a = sessions.create({ userId: "ada" });
    const b = sessions.create({ userId: "ada" });
    expect(a.sessionId).not.toBe(b.sessionId);
    expect(a.sessionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("stores and reads back the record", () => {
    const created = sessions.create({
      userId: "ada",
      title: "Transport",
      metadata: { source: "web" },
    });
    expect(sessions.get(created.sessionId)).toEqual(created);
  });

  it("lists a user's sessions most recently updated first", async () => {
    const first = sessions.create({ userId: "ada", title: "first" });
    const second = sessions.create({ userId: "ada", title: "second" });
    sessions.create({ userId: "grace", title: "other" });

    await new Promise((resolve) => setTimeout(resolve, 5));
    sessions.touch(first.sessionId);

    const listed = sessions.list({ userId: "ada" });
    expect(listed.map((session) => session.title)).toEqual(["first", "second"]);
    expect(listed.map((session) => session.sessionId)).not.toContain("other");
    expect(second.sessionId).toBeTruthy();
  });

  it("merges metadata on touch instead of replacing it", () => {
    const created = sessions.create({ userId: "ada", metadata: { source: "web" } });
    const touched = sessions.touch(created.sessionId, { metadata: { lastTurnAt: "now" } });
    expect(touched.metadata).toEqual({ source: "web", lastTurnAt: "now" });
  });

  it("renames without touching the id", () => {
    const created = sessions.create({ userId: "ada", title: "old" });
    const renamed = sessions.touch(created.sessionId, { title: "new" });
    expect(renamed.sessionId).toBe(created.sessionId);
    expect(renamed.title).toBe("new");
  });

  it("throws on an unknown session rather than silently creating one", () => {
    expect(() => sessions.touch("does-not-exist")).toThrow(/unknown session/i);
  });

  it("deletes", () => {
    const created = sessions.create({ userId: "ada" });
    sessions.delete(created.sessionId);
    expect(sessions.get(created.sessionId)).toBeNull();
  });

  it("produces the config LangGraph expects", () => {
    const created = sessions.create({ userId: "ada" });
    expect(sessions.configFor(created.sessionId)).toEqual({
      configurable: { thread_id: created.sessionId, checkpoint_ns: "" },
    });
    expect(sessions.configFor(created.sessionId, { checkpointNs: "sub" })).toEqual({
      configurable: { thread_id: created.sessionId, checkpoint_ns: "sub" },
    });
  });

  it("accepts a caller-supplied id so external systems can own it", () => {
    const created = sessions.create({ userId: "ada", sessionId: "external-1" });
    expect(created.sessionId).toBe("external-1");
    expect(sessions.get("external-1")?.userId).toBe("ada");
  });
});
