import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { JSONLoader } from "@langchain/classic/document_loaders/fs/json";
import { BaseDocumentLoader } from "@langchain/core/document_loaders/base";
import { Document } from "@langchain/core/documents";
import { MarkdownTextSplitter } from "@langchain/textsplitters";

/**
 * Load a JSON file as documents with LangChain's `JSONLoader`.
 *
 * `JSONLoader` produces **one document per string value**, not one per file. With no
 * pointers it walks the whole object and yields every string it finds; with pointers it
 * yields only the strings at or below them. That is why you usually want pointers: without
 * them a config file becomes dozens of one-line documents with no indication of where each
 * came from.
 *
 * @param pointers RFC 6901 JSON pointers, e.g. `["/memory_notes", "/preferences"]`.
 */
export async function loadJsonDocuments(
  filePath: string,
  pointers?: string[],
): Promise<Document[]> {
  const loader = new JSONLoader(filePath, pointers);
  return loader.load();
}

/**
 * Load a JSON file as a single document holding the whole object.
 *
 * The complement to {@link loadJsonDocuments}: when a record is only meaningful as a whole —
 * a session, an order, a user profile — one document with the parsed object in `metadata`
 * beats a scatter of leaf strings.
 */
export async function loadJsonAsSingleDocument(filePath: string): Promise<Document> {
  const raw = await readFile(filePath, "utf8");
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  return new Document({
    pageContent: JSON.stringify(parsed, null, 2),
    metadata: { source: filePath, format: "json", ...parsed },
  });
}

export type MarkdownSectionLoaderOptions = {
  /** Headings at or above this level start a new section. `2` splits on `#` and `##`. */
  maxHeadingLevel?: number;
  /** Drop sections whose body is only whitespace. Defaults to true. */
  skipEmptySections?: boolean;
};

/**
 * Split a Markdown file into one document per heading, carrying the heading trail as metadata.
 *
 * **On `UnstructuredMarkdownLoader`:** that class is Python-only. The JavaScript equivalent,
 * `UnstructuredLoader` in `@langchain/community`, is a client for a separate Unstructured API
 * server — it cannot parse a file locally, so an example built on it would not run without
 * standing up that service. This loader covers the case people actually reach for it for:
 * heading-aware sections instead of one undifferentiated blob. If you need Unstructured's
 * full element model (tables, images, page breaks), run its server and use
 * `UnstructuredLoader` against it.
 *
 * `metadata.breadcrumb` is what makes retrieved chunks legible later: a hit on "Memory
 * Patterns" is far more useful when it also says it lives under "Project Knowledge Base".
 */
export class MarkdownSectionLoader extends BaseDocumentLoader {
  readonly #filePath: string;
  readonly #maxHeadingLevel: number;
  readonly #skipEmptySections: boolean;

  constructor(filePath: string, options: MarkdownSectionLoaderOptions = {}) {
    super();
    this.#filePath = filePath;
    this.#maxHeadingLevel = options.maxHeadingLevel ?? 6;
    this.#skipEmptySections = options.skipEmptySections ?? true;
  }

  async load(): Promise<Document[]> {
    const raw = await readFile(this.#filePath, "utf8");
    const lines = raw.split(/\r?\n/);

    const documents: Document[] = [];
    /** Current heading text per level, so a section knows its ancestors. */
    const trail: string[] = [];
    let heading: string | null = null;
    let level = 0;
    let body: string[] = [];
    let order = 0;
    let inFence = false;

    const flush = () => {
      const content = body.join("\n").trim();
      body = [];
      if (heading === null && content === "") return;
      if (this.#skipEmptySections && content === "") return;
      documents.push(
        new Document({
          pageContent: heading === null ? content : `${"#".repeat(level)} ${heading}\n\n${content}`,
          metadata: {
            source: this.#filePath,
            file: basename(this.#filePath),
            format: "markdown",
            heading,
            level,
            breadcrumb: trail.slice(0, Math.max(level - 1, 0)).filter(Boolean),
            order: order++,
          },
        }),
      );
    };

    for (const line of lines) {
      // Don't mistake a "# comment" inside a fenced code block for a heading.
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      const match = inFence ? null : /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
      const hashes = match?.[1];
      const title = match?.[2];
      if (hashes !== undefined && title !== undefined && hashes.length <= this.#maxHeadingLevel) {
        flush();
        level = hashes.length;
        heading = title;
        trail.length = Math.max(level - 1, 0);
        trail[level - 1] = heading;
        continue;
      }
      body.push(line);
    }
    flush();
    return documents;
  }
}

/**
 * Sections, then a size cap. Two-stage splitting keeps chunks aligned to the document's own
 * structure instead of cutting mid-sentence at an arbitrary offset, while still bounding the
 * long sections that would otherwise blow the context window.
 */
export async function loadMarkdownChunks(
  filePath: string,
  options: { chunkSize?: number; chunkOverlap?: number } = {},
): Promise<Document[]> {
  const sections = await new MarkdownSectionLoader(filePath).load();
  const splitter = new MarkdownTextSplitter({
    chunkSize: options.chunkSize ?? 1000,
    chunkOverlap: options.chunkOverlap ?? 100,
  });
  return splitter.splitDocuments(sections);
}
