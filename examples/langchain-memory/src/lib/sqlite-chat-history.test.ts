import { DatabaseSync } from "node:sqlite";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import { beforeEach, describe, expect, it } from "vitest";
import { SqliteChatMessageHistory } from "./sqlite-chat-history.ts";

describe("SqliteChatMessageHistory", () => {
  let db: DatabaseSync;
  let history: SqliteChatMessageHistory;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    history = new SqliteChatMessageHistory({ database: db, sessionId: "sess-1" });
  });

  it("keeps insertion order", async () => {
    await history.addMessages([
      new SystemMessage("be terse"),
      new HumanMessage("hi"),
      new AIMessage("hello"),
    ]);
    const messages = await history.getMessages();
    expect(messages.map((message) => message.getType())).toEqual(["system", "human", "ai"]);
    expect(messages.map((message) => message.content)).toEqual(["be terse", "hi", "hello"]);
  });

  it("round-trips tool calls and tool results, not just text", async () => {
    await history.addMessages([
      new AIMessage({
        content: "",
        tool_calls: [{ name: "search", args: { q: "acp" }, id: "call-1", type: "tool_call" }],
      }),
      new ToolMessage({ content: "3 hits", tool_call_id: "call-1" }),
    ]);
    const [ai, toolResult] = await history.getMessages();
    expect((ai as AIMessage).tool_calls?.[0]).toMatchObject({ name: "search", id: "call-1" });
    expect((toolResult as ToolMessage).tool_call_id).toBe("call-1");
  });

  it("scopes rows by session id", async () => {
    const other = new SqliteChatMessageHistory({ database: db, sessionId: "sess-2" });
    await history.addMessage(new HumanMessage("mine"));
    await other.addMessage(new HumanMessage("theirs"));

    expect((await history.getMessages()).map((message) => message.content)).toEqual(["mine"]);
    expect((await other.getMessages()).map((message) => message.content)).toEqual(["theirs"]);
  });

  it("returns the last N messages in chronological order", async () => {
    await history.addMessages([
      new HumanMessage("one"),
      new AIMessage("two"),
      new HumanMessage("three"),
    ]);
    const recent = await history.getRecentMessages(2);
    expect(recent.map((message) => message.content)).toEqual(["two", "three"]);
  });

  it("clears only its own session", async () => {
    const other = new SqliteChatMessageHistory({ database: db, sessionId: "sess-2" });
    await history.addMessage(new HumanMessage("mine"));
    await other.addMessage(new HumanMessage("theirs"));

    await history.clear();
    expect(await history.getMessages()).toHaveLength(0);
    expect(await other.getMessages()).toHaveLength(1);
  });

  it("ignores an empty bulk insert", async () => {
    await history.addMessages([]);
    expect(await history.getMessages()).toHaveLength(0);
  });

  it("refuses a table name it would have to interpolate unsafely", () => {
    expect(
      () =>
        new SqliteChatMessageHistory({
          database: db,
          sessionId: "s",
          tableName: "messages; DROP TABLE sessions",
        }),
    ).toThrow(/unsafe table name/i);
  });
});
