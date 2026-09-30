import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../db.ts";
import { migrate } from "./migrate.ts";
import { createTestSchema, DATABASE_URL } from "./test-db.ts";

describe.skipIf(!DATABASE_URL)("migrate (needs OBSERVABILITY_DATABASE_URL)", () => {
  let db: Db;
  let schema: string;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ db, schema, drop } = await createTestSchema());
  });
  afterAll(async () => {
    await drop();
  });

  test("creates the observability table and its indexes", async () => {
    const applied = await migrate(db);
    expect(applied).toEqual([
      "001_observability_events.sql",
      "002_factory.sql",
      "003_factory_v2.sql",
    ]);

    const columns = await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'observability_events'`,
      [schema],
    );
    const names = columns.rows.map((r) => r.column_name);
    expect(names).toEqual(
      expect.arrayContaining(["id", "kind", "agent_id", "model", "session_id", "attributes"]),
    );

    const indexes = await db.query(
      "SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = 'observability_events'",
      [schema],
    );
    expect(indexes.rows.map((r) => r.indexname)).toEqual(
      expect.arrayContaining(["obs_session_time", "obs_agent_time", "obs_model_time"]),
    );
  });

  test("running it again applies nothing", async () => {
    expect(await migrate(db)).toEqual([]);
  });

  test("the kind check rejects an unknown kind", async () => {
    await expect(
      db.query(
        `INSERT INTO observability_events (id, kind, occurred_at, agent_id, session_id)
         VALUES ('x', 'bogus', now(), 'a', 's')`,
      ),
    ).rejects.toThrow(/check constraint/);
  });

  test("a failing migration rolls back and is not recorded", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
    try {
      await writeFile(path.join(dir, "001_ok.sql"), "CREATE TABLE t_ok (id int);");
      await writeFile(path.join(dir, "002_bad.sql"), "CREATE TABLE t_half (id int); SELECT nope;");
      await expect(migrate(db, dir)).rejects.toThrow(/002_bad.sql failed/);

      const tables = await db.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = $1",
        [schema],
      );
      const names = tables.rows.map((r) => r.table_name);
      expect(names).toContain("t_ok");
      expect(names).not.toContain("t_half");

      const recorded = await db.query("SELECT name FROM schema_migrations ORDER BY name");
      expect(recorded.rows.map((r) => r.name)).not.toContain("002_bad.sql");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
