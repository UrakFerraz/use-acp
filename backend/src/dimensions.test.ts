import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { MIGRATIONS_DIR, migrate } from "./db/migrate.ts";
import { createTestSchema, DATABASE_URL } from "./db/test-db.ts";
import type { Db } from "./db.ts";
import { harnessOf, splitEffort, thoughtInOutputOf, usageScopeOf, vendorOf } from "./dimensions.ts";

// [agent_id, model] pairs, fed to both the TS rules and migration 004's backfill
const FIXTURES: Array<[string, string | null]> = [
  ["claude", "sonnet"],
  ["claude", "claude-opus-5-5"],
  ["claude", "default"],
  ["claude", null],
  ["custom", "Anthropic/claude-x"],
  ["custom", "Haiku"],
  ["codex", "gpt-5-codex"],
  ["codex", "o3-mini"],
  ["codex", "default"],
  ["opencode", "o4-mini"],
  ["opencode", "codex-mini"],
  ["opencode", "opencode/big-pickle"],
  ["agy", "gemini-3.1-pro-high"],
  ["agy", "gemini-3-flash-low"],
  ["agy", "some-model-medium"],
  ["agy", null],
  ["teams", "sonnet"],
  ["software-factory", null],
  ["custom", "unknown"],
];

describe("harnessOf", () => {
  test("names the orchestrating agents, and everything else runs directly", () => {
    expect(harnessOf("teams")).toBe("teams");
    expect(harnessOf("software-factory")).toBe("software-factory");
    expect(harnessOf("custom")).toBe("custom");
    expect(harnessOf("claude")).toBe("direct");
  });
});

describe("vendorOf", () => {
  test("goes by model prefix, case-insensitively", () => {
    expect(vendorOf("Claude-Sonnet", "custom")).toBe("anthropic");
    expect(vendorOf("opus", "opencode")).toBe("anthropic");
    expect(vendorOf("gpt-5", "claude")).toBe("openai");
    expect(vendorOf("o1-preview", "custom")).toBe("openai");
    expect(vendorOf("gemini-3", "codex")).toBe("google");
  });

  test("falls back to the coding agent, else null", () => {
    expect(vendorOf("default", "claude")).toBe("anthropic");
    expect(vendorOf(null, "codex")).toBe("openai");
    expect(vendorOf(undefined, "agy")).toBe("google");
    expect(vendorOf("opencode/big-pickle", "opencode")).toBeNull();
  });
});

describe("usageScopeOf", () => {
  test("codex and opencode report only a turn's last model call", () => {
    expect(usageScopeOf("codex")).toBe("last_call");
    expect(usageScopeOf("opencode")).toBe("last_call");
  });

  test("everything else is taken to report the turn", () => {
    for (const agent of ["claude", "agy", "teams", "custom", "anything"]) {
      expect(usageScopeOf(agent)).toBe("turn");
    }
  });
});

describe("thoughtInOutputOf", () => {
  test("says where each agent counts its thinking, and null when that isn't known", () => {
    expect(thoughtInOutputOf("claude")).toBe(true);
    expect(thoughtInOutputOf("codex")).toBe(true);
    expect(thoughtInOutputOf("agy")).toBe(true);
    expect(thoughtInOutputOf("opencode")).toBe(false);
    expect(thoughtInOutputOf("custom")).toBeNull();
  });
});

describe("splitEffort", () => {
  test("splits a trailing level off the model id", () => {
    expect(splitEffort("gemini-3.1-pro-high")).toEqual({ model: "gemini-3.1-pro", effort: "high" });
    expect(splitEffort("x-low")).toEqual({ model: "x", effort: "low" });
  });

  test("leaves other ids alone", () => {
    expect(splitEffort("sonnet")).toEqual({ model: "sonnet", effort: null });
    expect(splitEffort("high")).toEqual({ model: "high", effort: null });
    expect(splitEffort("gemini-HIGH")).toEqual({ model: "gemini-HIGH", effort: null });
    expect(splitEffort(null)).toEqual({ model: null, effort: null });
  });
});

describe.skipIf(!DATABASE_URL)("dimensions agree with migration 004 (needs DB)", () => {
  let db: Db;
  let drop: () => Promise<void>;
  let dir: string;

  beforeAll(async () => {
    ({ db, drop } = await createTestSchema());
    // Stop before 004, store 001-shaped rows, then let 004 backfill them
    dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
    for (const name of ["001_observability_events.sql", "002_factory.sql", "003_factory_v2.sql"]) {
      await copyFile(path.join(MIGRATIONS_DIR, name), path.join(dir, name));
    }
    await migrate(db, dir);
  });
  afterAll(async () => {
    await drop();
    await rm(dir, { recursive: true, force: true });
  });

  test("the backfill derives what the TS rules derive", async () => {
    for (const [i, [agentId, model]] of FIXTURES.entries()) {
      await db.query(
        `INSERT INTO observability_events (id, kind, occurred_at, agent_id, model, session_id)
         VALUES ($1, 'turn', now(), $2, $3, 's')`,
        [`f${i}`, agentId, model],
      );
    }
    expect(await migrate(db)).toContain("004_observability_contexts.sql");

    const { rows } = await db.query(
      "SELECT id, harness, vendor, model, effort FROM observability_events",
    );
    const byId = new Map(rows.map((row) => [row.id as string, row]));
    for (const [i, [agentId, model]] of FIXTURES.entries()) {
      const split = splitEffort(model);
      expect(byId.get(`f${i}`), `${agentId} ${model}`).toEqual({
        id: `f${i}`,
        harness: harnessOf(agentId),
        vendor: vendorOf(split.model, agentId),
        model: split.model,
        effort: split.effort,
      });
    }
  });
});
