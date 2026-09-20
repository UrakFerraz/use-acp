/**
 * 2. The same short-term memory, on Redis.
 *
 *    Only the backend changes — `PersistentSaver` and the agent are byte-for-byte the code
 *    from example 01. That is the point of putting the storage seam behind an interface.
 *
 *    Needs a Redis server:
 *      docker run --rm -p 6379:6379 redis:7-alpine
 *      node examples/langchain-memory/src/02-short-term-redis.ts
 *
 *    With no server reachable the example says so and exits 0 rather than throwing.
 */
import { createAgent } from "langchain";
import { resolveModel, usingRealModel } from "./lib/model.ts";
import { PersistentSaver } from "./lib/persistent-saver.ts";
import { RedisCheckpointBackend, redisAvailable } from "./lib/redis-checkpoint-backend.ts";

const THREAD_ID = "demo-thread";

if (!(await redisAvailable())) {
  console.log(
    `No Redis at ${process.env.REDIS_URL ?? "redis://127.0.0.1:6379"}.\n` +
      "Start one with `docker run --rm -p 6379:6379 redis:7-alpine`, or set REDIS_URL.",
  );
  process.exit(0);
}

const backend = new RedisCheckpointBackend({
  key: "langchain-memory-example:checkpoints",
  // Abandoned chats shouldn't live forever. Expiring short-term memory is the main reason to
  // pick Redis over a file: it is a cache with a clock, and a conversation is a cache entry.
  ttlSeconds: 60 * 60,
});
const checkpointer = new PersistentSaver(backend);

const agent = createAgent({ model: resolveModel(), tools: [], checkpointer });
const config = { configurable: { thread_id: THREAD_ID } };

const before = await checkpointer.getTuple(config);
const priorMessages = (before?.checkpoint.channel_values.messages as unknown[] | undefined) ?? [];
console.log(`model: ${usingRealModel() ? "live" : "offline echo"}`);
console.log(`thread ${THREAD_ID} starts with ${priorMessages.length} message(s) in Redis\n`);

const turn = priorMessages.length === 0 ? "Remember: the port is 3008." : "Which port was it?";
console.log(`> ${turn}`);

const result = await agent.invoke({ messages: [{ role: "user", content: turn }] }, config);
for (const message of result.messages) {
  console.log(`  ${message.getType().padEnd(6)} ${JSON.stringify(message.content)}`);
}

console.log(`\nthreads in Redis: ${JSON.stringify(await backend.listThreads())}`);
console.log("Run again to continue the thread; it expires an hour after the last write.");

await checkpointer.close();
