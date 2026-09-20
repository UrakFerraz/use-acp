import { DatabaseSync } from "node:sqlite";
import {
  BaseStore,
  InvalidNamespaceError,
  type Item,
  type ListNamespacesOperation,
  type Operation,
  type OperationResults,
  type SearchItem,
} from "@langchain/langgraph-checkpoint";

/**
 * Namespaces are arrays; SQLite wants one string. ASCII unit separator (U+001F) is the
 * delimiter because it cannot appear in a sensible namespace label.
 *
 * Built with `String.fromCharCode` rather than written as an escape: formatters rewrite
 * the escape into a raw control character, which then sits invisibly in the source.
 */
const SEP = String.fromCharCode(0x1f);

type Row = {
  namespace: string;
  key: string;
  value: string;
  created_at: string;
  updated_at: string;
};

function encodeNamespace(namespace: string[]): string {
  for (const part of namespace) {
    if (part === "") throw new InvalidNamespaceError("Namespace labels cannot be empty.");
    if (part.includes(SEP)) {
      throw new InvalidNamespaceError(`Namespace label "${part}" contains a reserved character.`);
    }
  }
  // Trailing separator makes `LIKE prefix || '%'` a true path-segment prefix match, so
  // ["users"] does not match a sibling namespace named ["users-archive"].
  return namespace.length === 0 ? "" : `${namespace.join(SEP)}${SEP}`;
}

function decodeNamespace(encoded: string): string[] {
  return encoded === "" ? [] : encoded.slice(0, -1).split(SEP);
}

function rowToItem(row: Row): Item {
  return {
    namespace: decodeNamespace(row.namespace),
    key: row.key,
    value: JSON.parse(row.value) as Record<string, unknown>,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

/** Reads `a.b.c` out of a stored value so filters can target nested fields. */
function valueAtPath(value: Record<string, unknown>, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (acc, part) =>
        acc !== null && typeof acc === "object"
          ? (acc as Record<string, unknown>)[part]
          : undefined,
      value,
    );
}

function compare(actual: unknown, operator: string, expected: unknown): boolean {
  switch (operator) {
    case "$eq":
      return JSON.stringify(actual) === JSON.stringify(expected);
    case "$ne":
      return JSON.stringify(actual) !== JSON.stringify(expected);
    case "$gt":
      return (actual as number) > (expected as number);
    case "$gte":
      return (actual as number) >= (expected as number);
    case "$lt":
      return (actual as number) < (expected as number);
    case "$lte":
      return (actual as number) <= (expected as number);
    default:
      throw new Error(`Unsupported filter operator: ${operator}`);
  }
}

function matchesFilter(item: Item, filter: Record<string, unknown> | undefined): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([path, expected]) => {
    const actual = valueAtPath(item.value, path);
    if (expected !== null && typeof expected === "object" && !Array.isArray(expected)) {
      return Object.entries(expected as Record<string, unknown>).every(([operator, operand]) =>
        compare(actual, operator, operand),
      );
    }
    return compare(actual, "$eq", expected);
  });
}

/** Does a concrete namespace match a `listNamespaces` prefix/suffix pattern (`*` = any label)? */
function matchesPath(namespace: string[], path: (string | "*")[], from: "prefix" | "suffix") {
  if (path.length > namespace.length) return false;
  const window =
    from === "prefix" ? namespace.slice(0, path.length) : namespace.slice(-path.length);
  return path.every((part, index) => part === "*" || part === window[index]);
}

/**
 * A LangGraph {@link BaseStore} on top of `node:sqlite` — *long-term* memory.
 *
 * Where a checkpointer scopes state to one thread and one conversation, a store is shared:
 * namespaced, cross-thread, and outliving any single session. That is where user preferences,
 * learned facts and summaries belong. Pass an instance as `createAgent({ store })` and tools
 * reach it with `getStore()`.
 *
 * `BaseStore` has exactly one abstract method, `batch`, so the whole store is the four
 * operation handlers below.
 *
 * Not implemented: semantic (`query`) search, which needs an embeddings index. `search` throws
 * a clear error rather than silently returning unranked rows.
 */
export class SqliteStore extends BaseStore {
  readonly #db: DatabaseSync;
  readonly #ownsDb: boolean;

  constructor(database: string | DatabaseSync) {
    super();
    this.#ownsDb = typeof database === "string";
    this.#db = typeof database === "string" ? new DatabaseSync(database) : database;
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS store_items (
        namespace  TEXT NOT NULL,
        key        TEXT NOT NULL,
        value      TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (namespace, key)
      )
    `);
  }

  async batch<Op extends Operation[]>(operations: Op): Promise<OperationResults<Op>> {
    const results: unknown[] = [];
    for (const operation of operations) {
      if ("namespacePrefix" in operation) {
        results.push(this.#search(operation));
      } else if ("namespace" in operation && "value" in operation) {
        results.push(this.#put(operation));
      } else if ("namespace" in operation) {
        results.push(this.#get(operation));
      } else {
        results.push(this.#listNamespaces(operation));
      }
    }
    return results as OperationResults<Op>;
  }

  #get(operation: { namespace: string[]; key: string }): Item | null {
    const row = this.#db
      .prepare("SELECT * FROM store_items WHERE namespace = ? AND key = ?")
      .get(encodeNamespace(operation.namespace), operation.key) as Row | undefined;
    return row ? rowToItem(row) : null;
  }

  #put(operation: {
    namespace: string[];
    key: string;
    value: Record<string, unknown> | null;
  }): void {
    const namespace = encodeNamespace(operation.namespace);
    if (operation.value === null) {
      this.#db
        .prepare("DELETE FROM store_items WHERE namespace = ? AND key = ?")
        .run(namespace, operation.key);
      return;
    }
    const now = new Date().toISOString();
    this.#db
      .prepare(`
        INSERT INTO store_items (namespace, key, value, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `)
      .run(namespace, operation.key, JSON.stringify(operation.value), now, now);
  }

  #search(operation: {
    namespacePrefix: string[];
    filter?: Record<string, unknown>;
    limit?: number;
    offset?: number;
    query?: string;
  }): SearchItem[] {
    if (operation.query !== undefined) {
      throw new Error(
        "SqliteStore has no vector index, so semantic `query` search is unsupported. " +
          "Use `filter` for exact matches, or an InMemoryStore/pgvector store configured with embeddings.",
      );
    }
    const rows = this.#db
      .prepare(
        "SELECT * FROM store_items WHERE namespace LIKE ? ESCAPE '\\' ORDER BY updated_at DESC, key ASC",
      )
      .all(`${encodeNamespace(operation.namespacePrefix).replace(/[%_\\]/g, "\\$&")}%`) as Row[];

    const matched = rows.map(rowToItem).filter((item) => matchesFilter(item, operation.filter));
    const offset = operation.offset ?? 0;
    return matched.slice(offset, offset + (operation.limit ?? 10));
  }

  #listNamespaces(operation: ListNamespacesOperation): string[][] {
    const rows = this.#db
      .prepare("SELECT DISTINCT namespace FROM store_items ORDER BY namespace ASC")
      .all() as { namespace: string }[];

    const seen = new Set<string>();
    const namespaces: string[][] = [];
    for (const row of rows) {
      let namespace = decodeNamespace(row.namespace);
      const conditions = operation.matchConditions ?? [];
      if (!conditions.every((c) => matchesPath(namespace, c.path, c.matchType))) continue;
      if (operation.maxDepth !== undefined) namespace = namespace.slice(0, operation.maxDepth);
      const fingerprint = JSON.stringify(namespace);
      if (seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      namespaces.push(namespace);
    }
    return namespaces.slice(operation.offset, operation.offset + operation.limit);
  }

  /** Close the database, unless it was handed in and is owned by the caller. */
  async stop(): Promise<void> {
    if (this.#ownsDb) this.#db.close();
  }
}
