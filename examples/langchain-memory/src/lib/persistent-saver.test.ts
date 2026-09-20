import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgent } from "langchain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EchoChatModel } from "./model.ts";
import { PersistentSaver } from "./persistent-saver.ts";
import { SqliteCheckpointBackend } from "./sqlite-checkpoint-backend.ts";

describe("PersistentSaver", () => {
  let dir: string;
  let dbPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "lc-saver-"));
    dbPath = join(dir, "checkpoints.sqlite");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const openSaver = () => new PersistentSaver(new SqliteCheckpointBackend(dbPath));

  const runTurn = async (saver: PersistentSaver, threadId: string, text: string) => {
    const agent = createAgent({ model: new EchoChatModel(), tools: [], checkpointer: saver });
    return agent.invoke(
      { messages: [{ role: "user", content: text }] },
      { configurable: { thread_id: threadId } },
    );
  };

  it("restores a thread in a saver that never saw it written", async () => {
    const first = openSaver();
    await runTurn(first, "t1", "remember the port is 3008");
    await first.close();

    // A fresh saver over the same file stands in for a process restart.
    const second = openSaver();
    const result = await runTurn(second, "t1", "which port?");
    const contents = result.messages.map((message) => String(message.content));
    expect(result.messages).toHaveLength(4);
    expect(contents[0]).toBe("remember the port is 3008");
    expect(contents.at(-1)).toContain("2 human turn(s)");
    await second.close();
  });

  it("keeps threads separate", async () => {
    const saver = openSaver();
    await runTurn(saver, "t1", "alpha");
    await runTurn(saver, "t2", "beta");
    await saver.close();

    const reopened = openSaver();
    const tuple = await reopened.getTuple({ configurable: { thread_id: "t2" } });
    const messages = tuple?.checkpoint.channel_values.messages as { content: string }[];
    expect(messages.map((message) => message.content)).toContain("beta");
    expect(messages.map((message) => message.content)).not.toContain("alpha");
    await reopened.close();
  });

  it("lists checkpoints across every persisted thread", async () => {
    const saver = openSaver();
    await runTurn(saver, "t1", "alpha");
    await runTurn(saver, "t2", "beta");
    await saver.close();

    const reopened = openSaver();
    const threads = new Set<string>();
    for await (const tuple of reopened.list({})) {
      threads.add(String(tuple.config.configurable?.thread_id));
    }
    expect([...threads].sort()).toEqual(["t1", "t2"]);
    await reopened.close();
  });

  it("deleteThread clears the backing row, not just the in-memory copy", async () => {
    const saver = openSaver();
    await runTurn(saver, "t1", "alpha");
    await saver.deleteThread("t1");
    await saver.close();

    const reopened = openSaver();
    expect(await reopened.getTuple({ configurable: { thread_id: "t1" } })).toBeUndefined();
    await reopened.close();
  });

  it("preserves pending writes and parent links through a reload", async () => {
    const saver = openSaver();
    await runTurn(saver, "t1", "alpha");
    await runTurn(saver, "t1", "beta");
    const before = [];
    for await (const tuple of saver.list({ configurable: { thread_id: "t1" } })) before.push(tuple);
    await saver.close();

    const reopened = openSaver();
    const after = [];
    for await (const tuple of reopened.list({ configurable: { thread_id: "t1" } })) {
      after.push(tuple);
    }
    expect(after.map((tuple) => tuple.checkpoint.id)).toEqual(
      before.map((tuple) => tuple.checkpoint.id),
    );
    expect(after.map((tuple) => tuple.parentConfig?.configurable?.checkpoint_id)).toEqual(
      before.map((tuple) => tuple.parentConfig?.configurable?.checkpoint_id),
    );
    await reopened.close();
  });
});
