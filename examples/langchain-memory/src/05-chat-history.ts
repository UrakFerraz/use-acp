/**
 * 5. Chat history as a first-class table.
 *
 *    A checkpointer already persists messages, but as opaque graph state. Store the
 *    transcript separately when you need to *query* it: render a sidebar, export a
 *    conversation, count tokens per user, delete one message for a GDPR request.
 *
 *      node examples/langchain-memory/src/05-chat-history.ts
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { trimMessages } from "langchain";
import { EchoChatModel, resolveModel } from "./lib/model.ts";
import { SqliteChatMessageHistory } from "./lib/sqlite-chat-history.ts";

const DATA_DIR = join(import.meta.dirname, "..", ".data");
const DB_PATH = join(DATA_DIR, "chat-history.sqlite");
await mkdir(DATA_DIR, { recursive: true });
await rm(DB_PATH, { force: true }); // deterministic output

const history = new SqliteChatMessageHistory({ database: DB_PATH, sessionId: "sess-001" });
const model = resolveModel();

// The loop a checkpointer would otherwise hide: read history, call the model, append both
// sides. Worth writing out once, because it shows exactly what "memory" costs — every turn
// resends the window.
async function turn(text: string): Promise<void> {
  const question = new HumanMessage(text);
  const window = [
    new SystemMessage("You are a terse assistant."),
    ...(await history.getMessages()),
    question,
  ];
  const reply = await model.invoke(window);
  await history.addMessages([question, reply as AIMessage]);
}

await turn("What transport does use-acp use?");
await turn("And what does it publish to npm as?");
await turn("Summarise both answers.");

console.log("--- full transcript from SQLite ---");
for (const message of await history.getMessages()) {
  console.log(`  ${message.getType().padEnd(6)} ${message.content}`);
}

// Tool calls and message types survive the round trip; that is the reason to store LangChain's
// own `StoredMessage` shape rather than hand-rolled `{ role, content }` rows.
await history.addMessage(
  new AIMessage({
    content: "",
    tool_calls: [
      { name: "search_docs", args: { q: "websocket" }, id: "call-9", type: "tool_call" },
    ],
  }),
);
const restored = (await history.getMessages()).at(-1);
console.log(
  `\nround-tripped tool call: ${JSON.stringify((restored as AIMessage).tool_calls?.[0]?.name)}`,
);

console.log("\n--- last 2 messages only (a bounded window) ---");
for (const message of await history.getRecentMessages(2)) {
  console.log(`  ${message.getType().padEnd(6)} ${JSON.stringify(message.content).slice(0, 70)}`);
}

// A count-based window is crude. `trimMessages` bounds by tokens and keeps the conversation
// well-formed — it won't hand the model an orphaned tool result or drop the system prompt.
const trimmed = await trimMessages(await history.getMessages(), {
  maxTokens: 60,
  strategy: "last",
  startOn: "human",
  includeSystem: true,
  tokenCounter: model instanceof EchoChatModel ? (messages) => messages.length * 20 : model,
});
console.log(`\ntrimMessages kept ${trimmed.length} of ${(await history.getMessages()).length}`);

console.log("\n--- clearing this session ---");
await history.clear();
console.log(`messages after clear: ${(await history.getMessages()).length}`);

await history.close();
