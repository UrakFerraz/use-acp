import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Db } from "../db.ts";

export const DATABASE_URL = process.env.OBSERVABILITY_DATABASE_URL;

/**
 * A pool whose every connection is pinned to a schema of its own, so a test can create tables and
 * run migrations without touching real data. `drop()` removes the schema and closes the pool.
 */
export async function createTestSchema(): Promise<{
  db: Db;
  schema: string;
  drop: () => Promise<void>;
}> {
  const schema = `test_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);

  const db = new pg.Pool({
    connectionString: DATABASE_URL,
    max: 4,
    options: `-c search_path=${schema}`,
  });
  return {
    db,
    schema,
    drop: async () => {
      await db.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}
