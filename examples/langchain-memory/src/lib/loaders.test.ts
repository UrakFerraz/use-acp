import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  loadJsonAsSingleDocument,
  loadJsonDocuments,
  loadMarkdownChunks,
  MarkdownSectionLoader,
} from "./loaders.ts";

const MARKDOWN = `# Handbook

Intro paragraph.

## Setup

Install it.

### Ports

Each member gets a port.

\`\`\`bash
# not a heading
npx stdio-to-ws "opencode acp"
\`\`\`

## Memory

Short-term and long-term.
`;

describe("file loaders", () => {
  let dir: string;
  let jsonPath: string;
  let markdownPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "lc-loaders-"));
    jsonPath = join(dir, "session.json");
    markdownPath = join(dir, "handbook.md");
    await writeFile(
      jsonPath,
      JSON.stringify({
        session_id: "sess-1",
        preferences: { language: "en" },
        notes: ["first note", "second note"],
      }),
      "utf8",
    );
    await writeFile(markdownPath, MARKDOWN, "utf8");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("JSONLoader yields one document per string when given no pointers", async () => {
    const documents = await loadJsonDocuments(jsonPath);
    expect(documents.map((document) => document.pageContent)).toEqual([
      "sess-1",
      "en",
      "first note",
      "second note",
    ]);
  });

  it("JSONLoader narrows to a pointer", async () => {
    const documents = await loadJsonDocuments(jsonPath, ["/notes"]);
    expect(documents.map((document) => document.pageContent)).toEqual([
      "first note",
      "second note",
    ]);
  });

  it("loads a whole JSON record as one document with the fields as metadata", async () => {
    const document = await loadJsonAsSingleDocument(jsonPath);
    expect(document.metadata.session_id).toBe("sess-1");
    expect(document.metadata.preferences).toEqual({ language: "en" });
    expect(document.pageContent).toContain("second note");
  });

  it("splits Markdown into one document per heading", async () => {
    const documents = await new MarkdownSectionLoader(markdownPath).load();
    expect(documents.map((document) => document.metadata.heading)).toEqual([
      "Handbook",
      "Setup",
      "Ports",
      "Memory",
    ]);
  });

  it("records the heading trail so a chunk knows where it came from", async () => {
    const documents = await new MarkdownSectionLoader(markdownPath).load();
    const ports = documents.find((document) => document.metadata.heading === "Ports");
    expect(ports?.metadata.level).toBe(3);
    expect(ports?.metadata.breadcrumb).toEqual(["Handbook", "Setup"]);
  });

  it("does not mistake a comment inside a fenced block for a heading", async () => {
    const documents = await new MarkdownSectionLoader(markdownPath).load();
    expect(documents.map((document) => document.metadata.heading)).not.toContain("not a heading");
    const ports = documents.find((document) => document.metadata.heading === "Ports");
    expect(ports?.pageContent).toContain("# not a heading");
  });

  it("honours maxHeadingLevel", async () => {
    const documents = await new MarkdownSectionLoader(markdownPath, { maxHeadingLevel: 2 }).load();
    expect(documents.map((document) => document.metadata.heading)).toEqual([
      "Handbook",
      "Setup",
      "Memory",
    ]);
    const setup = documents.find((document) => document.metadata.heading === "Setup");
    expect(setup?.pageContent).toContain("### Ports");
  });

  it("caps chunk size while keeping section metadata", async () => {
    const chunks = await loadMarkdownChunks(markdownPath, { chunkSize: 60, chunkOverlap: 0 });
    expect(chunks.length).toBeGreaterThan(4);
    for (const chunk of chunks) expect(chunk.metadata.source).toBe(markdownPath);
  });
});
