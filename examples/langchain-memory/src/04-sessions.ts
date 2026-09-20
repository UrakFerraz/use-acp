/**
 * 4. Session management: unique ids, an index, and resuming the right conversation.
 *
 *    LangGraph knows only `configurable.thread_id`. It will accept any string, has no idea
 *    who owns it, and cannot list threads for a user. This example adds the missing half —
 *    a registry that mints ids, records owner/title/last-activity, and hands back the config.
 *
 *      node examples/langchain-memory/src/04-sessions.ts
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createAgent } from "langchain";
import { resolveModel } from "./lib/model.ts";
import { PersistentSaver } from "./lib/persistent-saver.ts";
import { SessionRegistry } from "./lib/sessions.ts";
import { SqliteCheckpointBackend } from "./lib/sqlite-checkpoint-backend.ts";

const DATA_DIR = join(import.meta.dirname, "..", ".data");
const DB_PATH = join(DATA_DIR, "sessions.sqlite");
await mkdir(DATA_DIR, { recursive: true });
await rm(DB_PATH, { force: true }); // deterministic output; drop this line to accumulate

const backend = new SqliteCheckpointBackend(DB_PATH);
// One file, several tables: the registry and the checkpoints share a transaction boundary,
// so a session row can never point at checkpoints that were rolled back.
const sessions = new SessionRegistry(backend.db);
const checkpointer = new PersistentSaver(backend);
const agent = createAgent({ model: resolveModel(), tools: [], checkpointer });

async function say(sessionId: string, text: string): Promise<string> {
  const result = await agent.invoke(
    { messages: [{ role: "user", content: text }] },
    sessions.configFor(sessionId),
  );
  // Last-activity is what orders a history sidebar, so bump it on every turn.
  sessions.touch(sessionId, { metadata: { lastTurnAt: new Date().toISOString() } });
  const reply = result.messages.at(-1)?.content;
  return typeof reply === "string" ? reply : JSON.stringify(reply);
}

const ada = sessions.create({ userId: "ada", title: "ACP transport questions" });
const grace = sessions.create({ userId: "grace", title: "Store design" });
console.log(`new session for ada:   ${ada.sessionId}`);
console.log(`new session for grace: ${grace.sessionId}\n`);

console.log("ada   >", await say(ada.sessionId, "We settled on WebSockets."));
console.log("grace >", await say(grace.sessionId, "I'm sketching a namespace layout."));

// Same registry, different thread: neither user can see the other's context.
console.log("\nada   >", await say(ada.sessionId, "Remind me what we settled on?"));

console.log("\n--- ada's sessions (most recent first) ---");
for (const session of sessions.list({ userId: "ada" })) {
  console.log(`  ${session.sessionId}  ${session.title}  updated ${session.updatedAt}`);
}

// Resuming is just handing the stored id back to the agent — a page reload, a new process,
// a different server, all the same operation.
console.log("\n--- resuming ada's session from its id alone ---");
const [resumed] = sessions.list({ userId: "ada", limit: 1 });
if (resumed) {
  const tuple = await checkpointer.getTuple(sessions.configFor(resumed.sessionId));
  const messages = (tuple?.checkpoint.channel_values.messages as unknown[] | undefined) ?? [];
  console.log(`  ${resumed.title} → ${messages.length} message(s) restored`);
}

// Renaming a session is metadata, not memory: the thread is untouched.
const renamed = sessions.touch(ada.sessionId, { title: "WebSocket transport decision" });
console.log(`\nrenamed to: ${renamed.title}`);

// Deleting a session has two halves, and forgetting the second one leaks the transcript.
sessions.delete(grace.sessionId);
await checkpointer.deleteThread(grace.sessionId);
console.log(`deleted grace's session; registry now has ${sessions.list().length} session(s)`);

await checkpointer.close();
