import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Db } from "../db.ts";

export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../../migrations");

// Any constant works; it only has to be the same for every process that migrates this database
const MIGRATION_LOCK_ID = 7_243_001;

/**
 * Applies `*.sql` files from `dir` in filename order, each in its own transaction, and records
 * each in `schema_migrations`. Returns the names it applied, so a second run returns nothing.
 *
 * A session-level advisory lock serialises concurrent runs (two servers starting together), so
 * the second waits for the first and then finds everything applied.
 */
export async function migrate(db: Db, dir: string = MIGRATIONS_DIR): Promise<string[]> {
  const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
  const applied: string[] = [];

  const client = await db.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    try {
      await client.query(
        `CREATE TABLE IF NOT EXISTS schema_migrations (
           name       text PRIMARY KEY,
           applied_at timestamptz NOT NULL DEFAULT now()
         )`,
      );
      const done = new Set(
        (await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map(
          (row) => row.name,
        ),
      );

      for (const name of files) {
        if (done.has(name)) continue;
        const sql = await readFile(path.join(dir, name), "utf8");
        try {
          await client.query("BEGIN");
          await client.query(sql);
          await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw new Error(`Migration ${name} failed: ${(error as Error).message}`);
        }
        applied.push(name);
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
    }
  } finally {
    client.release();
  }
  return applied;
}
