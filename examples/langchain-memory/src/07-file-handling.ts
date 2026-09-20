/**
 * 7. File handling: JSON and Markdown into LangChain `Document`s.
 *
 *    Loading a file is the easy half. The half that decides whether retrieval works is
 *    *granularity* — one document per file, per JSON pointer, or per Markdown heading — and
 *    what metadata each document carries, because that is all you have to explain a hit.
 *
 *      node examples/langchain-memory/src/07-file-handling.ts
 */
import { join } from "node:path";
import { InMemoryStore } from "@langchain/langgraph";
import {
  loadJsonAsSingleDocument,
  loadJsonDocuments,
  loadMarkdownChunks,
  MarkdownSectionLoader,
} from "./lib/loaders.ts";

const ROOT = join(import.meta.dirname, "..");
const SESSION_JSON = join(ROOT, "data", "session.json");
const KNOWLEDGE_MD = join(ROOT, "docs", "knowledge.md");

console.log("--- JSONLoader with no pointers ---");
const everyString = await loadJsonDocuments(SESSION_JSON);
console.log(`  ${everyString.length} document(s), one per string value in the file:`);
for (const doc of everyString.slice(0, 4)) console.log(`    ${JSON.stringify(doc.pageContent)}`);
console.log("    ... (note there is nothing saying which key each came from)");

console.log("\n--- JSONLoader with pointers ---");
const notes = await loadJsonDocuments(SESSION_JSON, ["/memory_notes"]);
console.log(`  /memory_notes → ${notes.length} document(s):`);
for (const doc of notes) console.log(`    ${doc.pageContent}`);

console.log("\n--- the whole record as one document ---");
const record = await loadJsonAsSingleDocument(SESSION_JSON);
console.log(`  pageContent: ${record.pageContent.length} chars`);
console.log(`  metadata.session_id: ${record.metadata.session_id}`);
console.log(`  metadata.preferences: ${JSON.stringify(record.metadata.preferences)}`);

console.log("\n--- Markdown, one document per heading ---");
const sections = await new MarkdownSectionLoader(KNOWLEDGE_MD).load();
for (const doc of sections) {
  const breadcrumb = (doc.metadata.breadcrumb as string[]).join(" › ");
  console.log(
    `  h${doc.metadata.level} ${String(doc.metadata.heading).padEnd(22)}` +
      `${breadcrumb ? `under ${breadcrumb}` : "(top level)"}  ${doc.pageContent.length} chars`,
  );
}

console.log("\n--- sections, then a size cap ---");
const chunks = await loadMarkdownChunks(KNOWLEDGE_MD, { chunkSize: 300, chunkOverlap: 40 });
console.log(`  ${sections.length} section(s) → ${chunks.length} chunk(s) under 300 chars`);

// Where this lands: loaded documents are long-term memory the agent didn't have to learn.
// Same store API as example 3, so a tool retrieves project docs exactly like user facts.
console.log("\n--- filing the documents into a LangGraph store ---");
const store = new InMemoryStore();
for (const [index, doc] of chunks.entries()) {
  await store.put(["docs", "knowledge"], `chunk-${index}`, {
    text: doc.pageContent,
    heading: doc.metadata.heading ?? null,
    source: doc.metadata.source,
  });
}
const hits = await store.search(["docs", "knowledge"], { limit: 3 });
console.log(
  `  ${(await store.search(["docs", "knowledge"], { limit: 100 })).length} chunk(s) stored`,
);
for (const hit of hits) console.log(`    ${hit.key}: ${String(hit.value.heading)}`);

console.log(
  "\nFor semantic search, give the store an embeddings index " +
    "(`new InMemoryStore({ index: { dims, embeddings } })`) and pass `query` to search.",
);
