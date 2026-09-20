import { randomUUID } from "node:crypto";
import { createAgent } from "langchain";
import { describe, expect, it } from "vitest";
import { EchoChatModel } from "./model.ts";
import { PersistentSaver } from "./persistent-saver.ts";
import { RedisCheckpointBackend, redisAvailable } from "./redis-checkpoint-backend.ts";

// These write to a real server, so they are opt-in: `REDIS_URL` must be set deliberately.
// Probing localhost by default would mean a plain `pnpm test` writing into whatever Redis
// happens to be running on this machine.
//
//   docker run --rm -p 6379:6379 redis:7-alpine
//   REDIS_URL=redis://127.0.0.1:6379 pnpm test examples/langchain-memory
//
// The probe runs at module scope, not in `beforeAll`: `it.runIf` is evaluated while tests are
// being collected, which happens before any hook has run.
const available = process.env.REDIS_URL ? await redisAvailable() : false;

describe("RedisCheckpointBackend", () => {
  const key = `langchain-memory-test:${randomUUID()}`;
  const openSaver = () => new PersistentSaver(new RedisCheckpointBackend({ key, ttlSeconds: 60 }));

  it.runIf(available)("restores a thread through a fresh saver", async () => {
    const first = openSaver();
    const agent = createAgent({ model: new EchoChatModel(), tools: [], checkpointer: first });
    await agent.invoke(
      { messages: [{ role: "user", content: "the port is 3008" }] },
      { configurable: { thread_id: "t1" } },
    );
    await first.close();

    const second = openSaver();
    const result = await createAgent({
      model: new EchoChatModel(),
      tools: [],
      checkpointer: second,
    }).invoke(
      { messages: [{ role: "user", content: "which port?" }] },
      { configurable: { thread_id: "t1" } },
    );
    expect(result.messages).toHaveLength(4);
    expect(String(result.messages.at(-1)?.content)).toContain("2 human turn(s)");

    await second.deleteThread("t1");
    await second.close();
  });

  it.runIf(available)("lists and drops threads", async () => {
    const saver = openSaver();
    const backend = new RedisCheckpointBackend({ key });
    const agent = createAgent({ model: new EchoChatModel(), tools: [], checkpointer: saver });
    await agent.invoke(
      { messages: [{ role: "user", content: "hi" }] },
      { configurable: { thread_id: "t2" } },
    );

    expect(await backend.listThreads()).toContain("t2");
    await saver.deleteThread("t2");
    expect(await backend.listThreads()).not.toContain("t2");

    await backend.close();
    await saver.close();
  });

  it("reports availability without throwing when nothing is listening", async () => {
    expect(typeof (await redisAvailable("redis://127.0.0.1:1"))).toBe("boolean");
  });
});
