/**
 * 3. Long-term memory: a LangGraph store, shared across threads.
 *
 *    A checkpointer remembers *this conversation*. A store remembers *this user* — it is
 *    namespaced, not threaded, so what the agent learns on Monday is there on Friday in a
 *    different session. Tools reach it through `getStore()`; no plumbing through state.
 *
 *      node examples/langchain-memory/src/03-long-term-store.ts
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { getStore, MemorySaver } from "@langchain/langgraph";
import { createAgent, tool } from "langchain";
import { z } from "zod";
import { resolveModel } from "./lib/model.ts";
import { SqliteStore } from "./lib/sqlite-store.ts";

const DATA_DIR = join(import.meta.dirname, "..", ".data");
await mkdir(DATA_DIR, { recursive: true });

const store = new SqliteStore(join(DATA_DIR, "long-term.sqlite"));
const USER_ID = "user-42";

/**
 * Namespaces are the access-control story. Scoping by user id means a tool physically cannot
 * read another user's memories — it never constructs their namespace.
 */
const memoriesFor = (userId: string) => ["memories", userId];

const rememberFact = tool(
  async ({ fact, kind }: { fact: string; kind: string }) => {
    const activeStore = getStore();
    if (!activeStore) throw new Error("No store bound to this run.");
    const key = `${kind}-${Date.now()}`;
    await activeStore.put(memoriesFor(USER_ID), key, {
      fact,
      kind,
      savedAt: new Date().toISOString(),
    });
    return `remembered (${kind}): ${fact}`;
  },
  {
    name: "remember_fact",
    description: "Save a durable fact about the user.",
    schema: z.object({
      fact: z.string().describe("The fact to remember."),
      kind: z.string().describe("A short category, e.g. preference or project."),
    }),
  },
);

const recallFacts = tool(
  async ({ kind }: { kind?: string }) => {
    const activeStore = getStore();
    if (!activeStore) throw new Error("No store bound to this run.");
    const items = await activeStore.search(memoriesFor(USER_ID), {
      ...(kind ? { filter: { kind } } : {}),
      limit: 20,
    });
    if (items.length === 0) return "nothing remembered yet";
    return items.map((item) => `- ${item.value.fact}`).join("\n");
  },
  {
    name: "recall_facts",
    description: "List remembered facts, optionally filtered by kind.",
    schema: z.object({ kind: z.string().optional() }),
  },
);

const agent = createAgent({
  // Scripted so the offline run exercises both tools; a live model picks these itself.
  model: resolveModel({
    toolCalls: [
      [
        {
          name: "remember_fact",
          args: { fact: "Prefers concise technical answers", kind: "preference" },
          id: "call-1",
        },
      ],
    ],
  }),
  tools: [rememberFact, recallFacts],
  checkpointer: new MemorySaver(),
  store,
});

console.log("--- session A: the agent learns something ---");
const sessionA = await agent.invoke(
  { messages: [{ role: "user", content: "Keep answers short and technical." }] },
  { configurable: { thread_id: "session-a" } },
);
console.log(sessionA.messages.at(-1)?.content, "\n");

// A different thread: no shared checkpoint, no shared message history. Only the store carries
// over — which is exactly the distinction between short-term and long-term memory.
console.log("--- session B: a new thread, reading the same store directly ---");
const remembered = await store.search(memoriesFor(USER_ID), { limit: 10 });
for (const item of remembered) {
  console.log(`  [${item.value.kind}] ${item.value.fact}  (key=${item.key})`);
}

console.log("\n--- filters ---");
console.log(
  "  kind=preference:",
  (await store.search(memoriesFor(USER_ID), { filter: { kind: "preference" } })).length,
  "item(s)",
);
console.log(
  "  kind!=preference:",
  (await store.search(memoriesFor(USER_ID), { filter: { kind: { $ne: "preference" } } })).length,
  "item(s)",
);

// Direct writes work too — an agent is not the only thing allowed to touch long-term memory.
await store.put(["profiles", USER_ID], "settings", { language: "en", detailLevel: "high" });
console.log("\nprofile:", (await store.get(["profiles", USER_ID], "settings"))?.value);

console.log("namespaces:", await store.listNamespaces({ maxDepth: 2 }));

console.log(
  "\nThe store file outlives the process; re-run to see the facts accumulate. " +
    "Delete examples/langchain-memory/.data/long-term.sqlite to start over.",
);
await store.stop();
