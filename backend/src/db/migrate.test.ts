import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../db.ts";
import { MIGRATIONS_DIR, migrate } from "./migrate.ts";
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
      "004_observability_contexts.sql",
      "005_context_cost_deltas.sql",
      "006_cache_prompt_tokens.sql",
      "007_newio.sql",
      "008_newio_agent_role.sql",
      "009_newio_agent_model.sql",
      "010_newio_agent_subagents.sql",
      "011_newio_agent_permission_mode.sql",
      "012_observability_usage_scope.sql",
      "013_observability_exact_usage.sql",
      "014_newio_agent_coordinator.sql",
      "015_newio_conversation_working_dir.sql",
      "016_newio_session_cwd.sql",
      "017_kanban.sql",
      "018_kanban_workers.sql",
      "019_factory_run_heartbeat.sql",
      "020_guardian_settings.sql",
      "021_kanban_release.sql",
      "022_kanban_release_base.sql",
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
      expect.arrayContaining([
        "obs_session_time",
        "obs_agent_time",
        "obs_model_time",
        "obs_context_time",
        "obs_harness_time",
        "obs_vendor_time",
        "obs_context_parent",
      ]),
    );
  });

  test("running it again applies nothing", async () => {
    expect(await migrate(db)).toEqual([]);
  });

  test("the kind check rejects an unknown kind", async () => {
    await expect(
      db.query(
        `INSERT INTO observability_events
           (id, kind, occurred_at, agent_id, session_id, context_id, context_kind, harness)
         VALUES ('x', 'bogus', now(), 'a', 's', 's', 'session', 'direct')`,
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

  test("004 converts 001-shaped rows in place", async () => {
    const legacy = await createTestSchema();
    const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
    try {
      for (const name of [
        "001_observability_events.sql",
        "002_factory.sql",
        "003_factory_v2.sql",
      ]) {
        await copyFile(path.join(MIGRATIONS_DIR, name), path.join(dir, name));
      }
      await migrate(legacy.db, dir);
      await legacy.db.query(
        `INSERT INTO observability_events (id, kind, occurred_at, agent_id, model, session_id,
                                           parent_id, total_tokens, attributes)
         VALUES ('t1', 'turn', now(), 'teams', 'sonnet', 's1', NULL, 100, '{}'),
                ('t1:geo', 'teammate', now(), 'claude', 'opus', 's1', 't1', 40,
                 '{"role": "geo", "memberName": "Geographer"}'),
                ('t1:x', 'teammate', now(), 'codex', NULL, 's1', 't1', 10, '{}'),
                ('c1', 'context', now(), 'agy', 'gemini-3.1-pro-high', 's2', NULL, NULL, '{}')`,
      );

      expect(await migrate(legacy.db)).toEqual([
        "004_observability_contexts.sql",
        "005_context_cost_deltas.sql",
        "006_cache_prompt_tokens.sql",
        "007_newio.sql",
        "008_newio_agent_role.sql",
        "009_newio_agent_model.sql",
        "010_newio_agent_subagents.sql",
        "011_newio_agent_permission_mode.sql",
        "012_observability_usage_scope.sql",
        "013_observability_exact_usage.sql",
        "014_newio_agent_coordinator.sql",
        "015_newio_conversation_working_dir.sql",
        "016_newio_session_cwd.sql",
        "017_kanban.sql",
        "018_kanban_workers.sql",
        "019_factory_run_heartbeat.sql",
        "020_guardian_settings.sql",
        "021_kanban_release.sql",
        "022_kanban_release_base.sql",
      ]);
      const { rows } = await legacy.db.query(
        `SELECT id, kind, context_id, context_parent_id, context_kind, context_label, harness,
                vendor, model, effort, included_in_parent
         FROM observability_events ORDER BY id`,
      );
      expect(rows).toEqual([
        {
          id: "c1",
          kind: "context",
          context_id: "s2",
          context_parent_id: null,
          context_kind: "session",
          context_label: null,
          harness: "direct",
          vendor: "google",
          model: "gemini-3.1-pro",
          effort: "high",
          included_in_parent: false,
        },
        {
          id: "t1",
          kind: "turn",
          context_id: "s1",
          context_parent_id: null,
          context_kind: "session",
          context_label: null,
          harness: "teams",
          vendor: "anthropic",
          model: "sonnet",
          effort: null,
          included_in_parent: false,
        },
        {
          id: "t1:geo",
          kind: "agent_turn",
          context_id: "s1:geo",
          context_parent_id: "s1",
          context_kind: "teammate",
          context_label: "Geographer",
          harness: "teams",
          vendor: "anthropic",
          model: "opus",
          effort: null,
          included_in_parent: true,
        },
        {
          id: "t1:x",
          kind: "agent_turn",
          context_id: "s1:codex",
          context_parent_id: "s1",
          context_kind: "teammate",
          context_label: null,
          harness: "teams",
          vendor: "openai",
          model: null,
          effort: null,
          included_in_parent: true,
        },
      ]);

      // The team turn's 100 tokens stay 100 in total: the supervisor keeps the 50 it spent itself
      const spend = await legacy.db.query(
        "SELECT id, total_tokens::int AS total FROM observability_spend ORDER BY id",
      );
      expect(spend.rows).toEqual([
        { id: "t1", total: 50 },
        { id: "t1:geo", total: 40 },
        { id: "t1:x", total: 10 },
      ]);
    } finally {
      await legacy.drop();
      await rm(dir, { recursive: true, force: true });
    }
  });
  test("006 counts a codex row's cached reads on top of its input", async () => {
    const legacy = await createTestSchema();
    const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
    try {
      for (const name of [
        "001_observability_events.sql",
        "002_factory.sql",
        "003_factory_v2.sql",
        "004_observability_contexts.sql",
        "005_context_cost_deltas.sql",
      ]) {
        await copyFile(path.join(MIGRATIONS_DIR, name), path.join(dir, name));
      }
      await migrate(legacy.db, dir);
      // A codex-acp turn as stored: total 50220 = 9295 + 605 + 40320, cached reads above input
      await legacy.db.query(
        `INSERT INTO observability_events (id, kind, occurred_at, agent_id, model, session_id,
                                           context_id, context_kind, harness, vendor,
                                           input_tokens, output_tokens, cached_read_tokens,
                                           total_tokens, started_at, ended_at, duration_ms, attributes)
         VALUES ('cx', 'turn', now(), 'codex', 'gpt-5.5', 's1', 's1', 'session', 'direct', 'openai',
                 9295, 605, 40320, 50220, now(), now(), 1, '{}'),
                ('cl', 'turn', now(), 'claude', 'sonnet', 's2', 's2', 'session', 'direct', 'anthropic',
                 20, 5, 60, 85, now(), now(), 1, '{}')`,
      );
      const prompt = async () =>
        (
          await legacy.db.query(
            "SELECT id, prompt_tokens::int AS prompt FROM observability_spend ORDER BY id",
          )
        ).rows;
      // 004's OpenAI branch: the denominator is input alone
      expect(await prompt()).toEqual([
        { id: "cl", prompt: 80 },
        { id: "cx", prompt: 9295 },
      ]);

      expect(await migrate(legacy.db)).toEqual([
        "006_cache_prompt_tokens.sql",
        "007_newio.sql",
        "008_newio_agent_role.sql",
        "009_newio_agent_model.sql",
        "010_newio_agent_subagents.sql",
        "011_newio_agent_permission_mode.sql",
        "012_observability_usage_scope.sql",
        "013_observability_exact_usage.sql",
        "014_newio_agent_coordinator.sql",
        "015_newio_conversation_working_dir.sql",
        "016_newio_session_cwd.sql",
        "017_kanban.sql",
        "018_kanban_workers.sql",
        "019_factory_run_heartbeat.sql",
        "020_guardian_settings.sql",
        "021_kanban_release.sql",
        "022_kanban_release_base.sql",
      ]);
      expect(await prompt()).toEqual([
        { id: "cl", prompt: 80 },
        { id: "cx", prompt: 49_615 },
      ]);
    } finally {
      await legacy.drop();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("012 marks what stored counts cover, and leaves the counts as they were", async () => {
    const legacy = await createTestSchema();
    const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
    try {
      for (const name of [
        "001_observability_events.sql",
        "002_factory.sql",
        "003_factory_v2.sql",
        "004_observability_contexts.sql",
        "005_context_cost_deltas.sql",
        "006_cache_prompt_tokens.sql",
      ]) {
        await copyFile(path.join(MIGRATIONS_DIR, name), path.join(dir, name));
      }
      await migrate(legacy.db, dir);
      const row = (
        id: string,
        kind: string,
        agent: string,
        harness: string,
        total: number | null,
      ) =>
        legacy.db.query(
          `INSERT INTO observability_events (id, kind, occurred_at, agent_id, session_id, context_id,
                                             context_kind, harness, input_tokens, output_tokens,
                                             total_tokens, context_used, context_size, attributes)
           VALUES ($1, $2, now(), $3, 's', 's', 'session', $4, $5, $5, $5, $6, $6, '{}')`,
          [id, kind, agent, harness, total, kind === "context" ? 1 : null],
        );
      await row("agy-turn", "turn", "agy", "newio", 500);
      await row("agy-factory", "agent_turn", "agy", "software-factory", 500);
      // A team member's context id is made up, so its conversations cannot be told apart
      await row("agy-team", "agent_turn", "agy", "teams", 500);
      await row("agy-silent", "turn", "agy", "direct", null);
      await row("codex-turn", "turn", "codex", "direct", 500);
      await row("opencode-turn", "turn", "opencode", "newio", 500);
      await row("claude-turn", "turn", "claude", "direct", 500);
      await row("custom-turn", "turn", "custom", "custom", 500);
      await row("codex-window", "context", "codex", "direct", null);

      await migrate(legacy.db);
      const { rows } = await legacy.db.query(
        `SELECT id, usage_scope, thought_in_output, total_tokens::int AS total
           FROM observability_events ORDER BY id`,
      );
      expect(rows).toEqual([
        {
          id: "agy-factory",
          usage_scope: "session_cumulative",
          thought_in_output: true,
          total: 500,
        },
        { id: "agy-silent", usage_scope: "turn", thought_in_output: true, total: null },
        { id: "agy-team", usage_scope: "turn", thought_in_output: true, total: 500 },
        { id: "agy-turn", usage_scope: "session_cumulative", thought_in_output: true, total: 500 },
        { id: "claude-turn", usage_scope: "turn", thought_in_output: true, total: 500 },
        { id: "codex-turn", usage_scope: "last_call", thought_in_output: true, total: 500 },
        { id: "codex-window", usage_scope: "turn", thought_in_output: null, total: null },
        { id: "custom-turn", usage_scope: "turn", thought_in_output: null, total: 500 },
        { id: "opencode-turn", usage_scope: "last_call", thought_in_output: false, total: 500 },
      ]);
    } finally {
      await legacy.drop();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
