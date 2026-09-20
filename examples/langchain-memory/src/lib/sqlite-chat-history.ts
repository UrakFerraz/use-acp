import { DatabaseSync } from "node:sqlite";
import { BaseListChatMessageHistory } from "@langchain/core/chat_history";
import {
  type BaseMessage,
  mapChatMessagesToStoredMessages,
  mapStoredMessagesToChatMessages,
  type StoredMessage,
} from "@langchain/core/messages";

export type SqliteChatMessageHistoryOptions = {
  /** An open database, or a file path / `":memory:"` for the history to own. */
  database: string | DatabaseSync;
  /** Scopes the rows. Use the session id from the session registry. */
  sessionId: string;
  /** Defaults to `chat_messages`. */
  tableName?: string;
};

/**
 * Durable chat history for one session, stored as LangChain's `StoredMessage` JSON.
 *
 * `mapChatMessagesToStoredMessages` / `mapStoredMessagesToChatMessages` are the pair that
 * makes this safe: they preserve message type, tool calls and metadata, so an `AIMessage`
 * with tool calls comes back as an `AIMessage` with tool calls rather than as plain text.
 * Hand-rolling `{ role, content }` rows is the usual way to lose that.
 *
 * A checkpointer already stores messages as part of graph state. Reach for this when you want
 * the transcript as a first-class table — to render a history sidebar, export it, or query it
 * — rather than as an opaque checkpoint blob.
 */
export class SqliteChatMessageHistory extends BaseListChatMessageHistory {
  lc_namespace = ["langchain", "stores", "message", "sqlite"];

  readonly #db: DatabaseSync;
  readonly #ownsDb: boolean;
  readonly #sessionId: string;
  readonly #table: string;

  constructor(options: SqliteChatMessageHistoryOptions) {
    super();
    this.#ownsDb = typeof options.database === "string";
    this.#db =
      typeof options.database === "string" ? new DatabaseSync(options.database) : options.database;
    this.#sessionId = options.sessionId;
    this.#table = options.tableName ?? "chat_messages";
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(this.#table)) {
      throw new Error(`Unsafe table name: ${this.#table}`);
    }
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS ${this.#table} (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        message    TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);
    this.#db.exec(
      `CREATE INDEX IF NOT EXISTS ${this.#table}_session_idx ON ${this.#table} (session_id, id)`,
    );
  }

  get sessionId(): string {
    return this.#sessionId;
  }

  async getMessages(): Promise<BaseMessage[]> {
    const rows = this.#db
      .prepare(`SELECT message FROM ${this.#table} WHERE session_id = ? ORDER BY id ASC`)
      .all(this.#sessionId) as { message: string }[];
    return mapStoredMessagesToChatMessages(
      rows.map((row) => JSON.parse(row.message) as StoredMessage),
    );
  }

  async addMessage(message: BaseMessage): Promise<void> {
    await this.addMessages([message]);
  }

  /** Bulk insert in one transaction — one round trip instead of one per message. */
  async addMessages(messages: BaseMessage[]): Promise<void> {
    if (messages.length === 0) return;
    const stored = mapChatMessagesToStoredMessages(messages);
    const now = new Date().toISOString();
    const insert = this.#db.prepare(
      `INSERT INTO ${this.#table} (session_id, message, created_at) VALUES (?, ?, ?)`,
    );
    this.#db.exec("BEGIN");
    try {
      for (const message of stored) insert.run(this.#sessionId, JSON.stringify(message), now);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  async clear(): Promise<void> {
    this.#db.prepare(`DELETE FROM ${this.#table} WHERE session_id = ?`).run(this.#sessionId);
  }

  /** The last `count` messages, for building a bounded prompt window. */
  async getRecentMessages(count: number): Promise<BaseMessage[]> {
    const rows = this.#db
      .prepare(`SELECT message FROM ${this.#table} WHERE session_id = ? ORDER BY id DESC LIMIT ?`)
      .all(this.#sessionId, count) as { message: string }[];
    return mapStoredMessagesToChatMessages(
      rows.reverse().map((row) => JSON.parse(row.message) as StoredMessage),
    );
  }

  async close(): Promise<void> {
    if (this.#ownsDb) this.#db.close();
  }
}
