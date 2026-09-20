import { DatabaseSync } from "node:sqlite";
import type { CheckpointBackend } from "./checkpoint-backend.ts";

/**
 * SQLite-backed checkpoint storage, on Node's built-in `node:sqlite` — no native module to
 * compile, no dependency to install. Pass a file path to persist across restarts, or
 * `":memory:"` for a throwaway database in tests.
 */
export class SqliteCheckpointBackend implements CheckpointBackend {
  readonly #db: DatabaseSync;

  constructor(filename: string) {
    this.#db = new DatabaseSync(filename);
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS checkpoint_threads (
        thread_id  TEXT PRIMARY KEY,
        payload    TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
  }

  async read(threadId: string): Promise<string | null> {
    const row = this.#db
      .prepare("SELECT payload FROM checkpoint_threads WHERE thread_id = ?")
      .get(threadId) as { payload: string } | undefined;
    return row?.payload ?? null;
  }

  async write(threadId: string, payload: string): Promise<void> {
    this.#db
      .prepare(`
        INSERT INTO checkpoint_threads (thread_id, payload, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
      `)
      .run(threadId, payload, new Date().toISOString());
  }

  async remove(threadId: string): Promise<void> {
    this.#db.prepare("DELETE FROM checkpoint_threads WHERE thread_id = ?").run(threadId);
  }

  async listThreads(): Promise<string[]> {
    const rows = this.#db
      .prepare("SELECT thread_id FROM checkpoint_threads ORDER BY updated_at DESC")
      .all() as { thread_id: string }[];
    return rows.map((row) => row.thread_id);
  }

  async close(): Promise<void> {
    this.#db.close();
  }

  /** The open handle, so a process can share one database file across the other examples. */
  get db(): DatabaseSync {
    return this.#db;
  }
}
