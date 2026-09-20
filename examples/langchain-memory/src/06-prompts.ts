/**
 * 6. Prompt persistence: JSON, YAML, and LangChain Hub.
 *
 *    A prompt is configuration, not code, and it changes on a different schedule than the
 *    program around it. Three places to keep it, with different trade-offs:
 *
 *      - a hand-written spec file (JSON/YAML) — reviewable, diffable, pinned by git;
 *      - LangChain's own serialization — lossless, machine-shaped, for prompts code builds;
 *      - LangChain Hub — versioned centrally, editable without a redeploy, needs the network.
 *
 *      node examples/langchain-memory/src/06-prompts.ts
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { ChatPromptTemplate, MessagesPlaceholder } from "@langchain/core/prompts";
import {
  hubConfigured,
  loadPromptSpec,
  loadSerializedPrompt,
  resolvePrompt,
  savePromptSpec,
  saveSerializedPrompt,
} from "./lib/prompts.ts";

const PROMPT_DIR = join(import.meta.dirname, "..", "prompts");
const DATA_DIR = join(import.meta.dirname, "..", ".data");
await mkdir(DATA_DIR, { recursive: true });

const variables = { project: "use-acp", max_sentences: 2, question: "How do I connect?" };

console.log("--- JSON spec ---");
const fromJson = await loadPromptSpec(join(PROMPT_DIR, "assistant.json"));
console.log(`  ${fromJson.spec.name} v${fromJson.spec.version}`);
for (const message of await fromJson.prompt.formatMessages(variables)) {
  console.log(`  ${message.getType().padEnd(6)} ${String(message.content).split("\n")[0]}`);
}

console.log("\n--- YAML spec (same loader, same shape) ---");
const fromYaml = await loadPromptSpec(join(PROMPT_DIR, "assistant.yaml"));
console.log(`  ${fromYaml.spec.name} v${fromYaml.spec.version}`);
for (const message of await fromYaml.prompt.formatMessages(variables)) {
  console.log(`  ${message.getType().padEnd(6)} ${String(message.content).split("\n")[0]}`);
}

console.log("\n--- writing a spec back out ---");
const editedPath = join(DATA_DIR, "assistant.edited.yaml");
await savePromptSpec(editedPath, {
  ...fromYaml.spec,
  version: "1.2.0",
  messages: [
    ...fromYaml.spec.messages,
    { role: "system", content: "Prefer TypeScript over JavaScript in examples." },
  ],
});
console.log(`  wrote ${editedPath} (v${(await loadPromptSpec(editedPath)).spec.version})`);

console.log("\n--- LangChain serialization (lossless round trip) ---");
// A `MessagesPlaceholder` is a slot for the chat history from example 5. The spec format
// above has no way to express a non-text message slot; `toJSON()` does, which is exactly
// when you want this format instead.
const withHistory = ChatPromptTemplate.fromMessages([
  ["system", "You are a terse assistant for the {project} project."],
  new MessagesPlaceholder("history"),
  ["human", "{question}"],
]);

const serializedPath = join(DATA_DIR, "assistant.serialized.json");
await saveSerializedPrompt(serializedPath, withHistory);
const reloaded = await loadSerializedPrompt(serializedPath);
console.log(`  input variables after reload: ${JSON.stringify(reloaded.inputVariables)}`);
for (const message of await reloaded.formatMessages({
  project: "use-acp",
  history: [new HumanMessage("Earlier: which port?"), new AIMessage("3008.")],
  question: "How do I connect?",
})) {
  console.log(`  ${message.getType().padEnd(6)} ${message.content}`);
}
console.log(
  "  note: load() instantiates classes named in the file — only ever call it on files you wrote.",
);

console.log("\n--- LangChain Hub ---");
if (!hubConfigured()) {
  console.log("  LANGSMITH_API_KEY not set, skipping the live pull.");
  console.log("  With a key: pullPromptFromHub('hwchase17/react') returns a ChatPromptTemplate.");
} else {
  const { prompt, source } = await resolvePrompt({
    hubRef: process.env.LANGCHAIN_HUB_PROMPT ?? "hwchase17/react",
    fallbackPath: join(PROMPT_DIR, "assistant.yaml"),
  });
  console.log(`  source: ${source}`);
  console.log(`  input variables: ${JSON.stringify(prompt.inputVariables)}`);
}

// Whatever the source, the fallback path is what keeps an outage from taking the agent down.
const resolved = await resolvePrompt({ fallbackPath: join(PROMPT_DIR, "assistant.yaml") });
console.log(`\nresolvePrompt without a hub ref → source: ${resolved.source}`);
