import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { RunnableConfig } from "@langchain/core/runnables";

export type SessionRecord = {
  sessionId: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  metadata: Record<string, unknown>;
};

type SessionRow = {
  session_id: string;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  metadata: string;
};

const toRecord = (row: SessionRow): SessionRecord => ({
  sessionId: row.session_id,
  userId: row.user_id,
  title: row.title,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  metadata: JSON.parse(row.metadata) as Record<string, unknown>,
});

/**
 * The index that ties the other pieces together.
 *
 * LangGraph identifies a conversation by `configurable.thread_id`, and nothing more — it will
 * happily accept any string and has no notion of who owns it or when it was last used. This
 * registry is the missing half: it mints the id, records the owner, title and last activity,
 * and hands back the `RunnableConfig` the agent expects.
 *
 * The session id is used verbatim as the thread id and as the chat-history `session_id`, so
 * one id addresses the checkpointer, the transcript table and this registry.
 */
export class SessionRegistry {
  readonly #db: DatabaseSync;
  readonly #ownsDb: boolean;

  constructor(database: string | DatabaseSync) {
    this.#ownsDb = typeof database === "string";
    this.#db = typeof database === "string" ? new DatabaseSync(database) : database;
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL,
        title      TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        metadata   TEXT NOT NULL
      )
    `);
    this.#db.exec("CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id, updated_at)");
  }

  /**
   * Mint a session. `randomUUID` rather than a counter: ids end up in URLs and log lines, and
   * a guessable id in a multi-user app is an invitation to read someone else's thread.
   */
  create(options: {
    userId: string;
    title?: string;
    metadata?: Record<string, unknown>;
    sessionId?: string;
  }): SessionRecord {
    const now = new Date().toISOString();
    const record: SessionRecord = {
      sessionId: options.sessionId ?? randomUUID(),
      userId: options.userId,
      title: options.title ?? "New conversation",
      createdAt: now,
      updatedAt: now,
      metadata: options.metadata ?? {},
    };
    this.#db
      .prepare(
        "INSERT INTO sessions (session_id, user_id, title, created_at, updated_at, metadata) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        record.sessionId,
        record.userId,
        record.title,
        record.createdAt,
        record.updatedAt,
        JSON.stringify(record.metadata),
      );
    return record;
  }

  get(sessionId: string): SessionRecord | null {
    const row = this.#db.prepare("SELECT * FROM sessions WHERE session_id = ?").get(sessionId) as
      | SessionRow
      | undefined;
    return row ? toRecord(row) : null;
  }

  /** A user's sessions, most recently used first — the shape a history sidebar wants. */
  list(options: { userId?: string; limit?: number } = {}): SessionRecord[] {
    const limit = options.limit ?? 50;
    const rows = (
      options.userId === undefined
        ? this.#db.prepare("SELECT * FROM sessions ORDER BY updated_at DESC LIMIT ?").all(limit)
        : this.#db
            .prepare("SELECT * FROM sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?")
            .all(options.userId, limit)
    ) as SessionRow[];
    return rows.map(toRecord);
  }

  /** Bump `updatedAt`, and optionally rename or merge metadata. Call it after each turn. */
  touch(
    sessionId: string,
    patch: { title?: string; metadata?: Record<string, unknown> } = {},
  ): SessionRecord {
    const current = this.get(sessionId);
    if (!current) throw new Error(`Unknown session: ${sessionId}`);
    const next: SessionRecord = {
      ...current,
      title: patch.title ?? current.title,
      metadata: { ...current.metadata, ...patch.metadata },
      updatedAt: new Date().toISOString(),
    };
    this.#db
      .prepare("UPDATE sessions SET title = ?, metadata = ?, updated_at = ? WHERE session_id = ?")
      .run(next.title, JSON.stringify(next.metadata), next.updatedAt, sessionId);
    return next;
  }

  delete(sessionId: string): void {
    this.#db.prepare("DELETE FROM sessions WHERE session_id = ?").run(sessionId);
  }

  /**
   * The config every LangGraph call needs. `checkpoint_ns` keeps unrelated features writing
   * into the same thread from colliding; leave it empty for a plain chat.
   */
  configFor(sessionId: string, options: { checkpointNs?: string } = {}): RunnableConfig {
    return {
      configurable: {
        thread_id: sessionId,
        checkpoint_ns: options.checkpointNs ?? "",
      },
    };
  }

  close(): void {
    if (this.#ownsDb) this.#db.close();
  }
}
