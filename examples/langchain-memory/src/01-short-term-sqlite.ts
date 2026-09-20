/**
 * 1. Short-term memory that survives a restart (SQLite).
 *
 *    Run it twice. The second run starts a brand new process with a brand new saver, and the
 *    agent still has the first run's conversation, because the thread was read back out of
 *    `.data/short-term.sqlite`.
 *
 *      node examples/langchain-memory/src/01-short-term-sqlite.ts
 *      node examples/langchain-memory/src/01-short-term-sqlite.ts
 *      node examples/langchain-memory/src/01-short-term-sqlite.ts --reset
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createAgent } from "langchain";
import { resolveModel, usingRealModel } from "./lib/model.ts";
import { PersistentSaver } from "./lib/persistent-saver.ts";
import { SqliteCheckpointBackend } from "./lib/sqlite-checkpoint-backend.ts";

const DATA_DIR = join(import.meta.dirname, "..", ".data");
const DB_PATH = join(DATA_DIR, "short-term.sqlite");

// A thread id is the unit of short-term memory. Everything the agent remembers "in this
// conversation" is the checkpoint chain stored under this id — see 04 for minting real ones.
const THREAD_ID = "demo-thread";

if (process.argv.includes("--reset")) {
  await rm(DB_PATH, { force: true });
  console.log(`Removed ${DB_PATH}`);
  process.exit(0);
}

await mkdir(DATA_DIR, { recursive: true });

const backend = new SqliteCheckpointBackend(DB_PATH);
const checkpointer = new PersistentSaver(backend);

const agent = createAgent({
  model: resolveModel(),
  tools: [],
  checkpointer,
});

const config = { configurable: { thread_id: THREAD_ID } };

// What the checkpointer already holds for this thread, before we say anything.
const before = await checkpointer.getTuple(config);
const priorMessages = (before?.checkpoint.channel_values.messages as unknown[] | undefined) ?? [];
console.log(`model: ${usingRealModel() ? "live" : "offline echo"}`);
console.log(`thread ${THREAD_ID} starts with ${priorMessages.length} message(s) on disk\n`);

const turn = priorMessages.length === 0 ? "My name is Ada and I work on ACP." : "What is my name?";
console.log(`> ${turn}`);

const result = await agent.invoke({ messages: [{ role: "user", content: turn }] }, config);

for (const message of result.messages) {
  console.log(`  ${message.getType().padEnd(6)} ${JSON.stringify(message.content)}`);
}

// `list` walks the checkpoint chain — one entry per superstep, newest first. This is what
// makes time travel possible: pass any entry's `checkpoint_id` back in `configurable` to
// resume the thread from that point.
const checkpoints: string[] = [];
for await (const tuple of checkpointer.list(config)) {
  checkpoints.push(`${tuple.checkpoint.id} (${tuple.metadata?.source ?? "?"})`);
}
console.log(`\n${checkpoints.length} checkpoint(s) in this thread:`);
for (const line of checkpoints.slice(0, 5)) console.log(`  ${line}`);

console.log(`\nRun again to see the thread grow. \`--reset\` deletes ${DB_PATH}.`);
await checkpointer.close();
