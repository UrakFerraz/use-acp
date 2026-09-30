import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { QualityConfig } from "./config.ts";
import {
  asEnvelope,
  detectQuality,
  type QualityCheckResult,
  type QualityContext,
  qualityCommands,
  runQuality,
  runTests,
  TAIL_CHARS,
} from "./quality.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "factory-quality-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function quality(overrides: Partial<QualityConfig>): QualityConfig {
  return {
    test: null,
    lint: null,
    typecheck: null,
    build: null,
    timeout_seconds: 30,
    test_timeout_seconds: 30,
    ...overrides,
  };
}

function ctx(config: QualityConfig | null, seen: QualityCheckResult[] = []): QualityContext {
  return {
    workspace: dir,
    logDir: (name) => join(dir, ".factory", "quality", `03_${name}`),
    config,
    onCheck: (result) => seen.push(result),
  };
}

const node = (code: string) => ["node", "-e", code];

describe("detectQuality", () => {
  it("reads package.json scripts with the lockfile's package manager, preferring lint:ci", () => {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        scripts: {
          test: "vitest",
          lint: "biome check --write",
          "lint:ci": "biome check",
          typecheck: "tsc",
        },
      }),
    );
    writeFileSync(join(dir, "pnpm-lock.yaml"), "");
    expect(detectQuality(dir)).toEqual({
      test: ["pnpm", "run", "test"],
      lint: ["pnpm", "run", "lint:ci"],
      typecheck: ["pnpm", "run", "typecheck"],
      build: null,
    });
  });

  it("finds nothing without a package.json", () => {
    expect(detectQuality(dir)).toEqual({ test: null, lint: null, typecheck: null, build: null });
  });

  it("a configured command wins over the detected one", () => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "jest" } }));
    expect(
      qualityCommands({ workspace: dir, config: quality({ test: ["bun", "test"] }) }).test,
    ).toEqual(["bun", "test"]);
  });
});

describe("runTests", () => {
  it("passes on exit 0 and logs the run to command.log", async () => {
    const seen: QualityCheckResult[] = [];
    const result = await runTests(ctx(quality({ test: node("console.log('ok')") }), seen));
    expect(result.passed).toBe(true);
    expect(result.failures).toEqual([]);
    expect(seen).toHaveLength(1);
    const log = readFileSync(result.artifacts[0] ?? "", "utf8");
    expect(log).toMatch(/^\$ node -e 'console\.log\('\\''ok'\\''\)'\nexit: 0\n/);
  });

  it("a failure carries the command, exit code and verbatim output tail", async () => {
    const result = await runTests(
      ctx(quality({ test: node("console.error('AssertionError: 1 !== 2'); process.exit(1)") })),
    );
    expect(result.passed).toBe(false);
    expect(result.failures[0]).toMatch(/^test: `node -e .*` exited 1\nAssertionError: 1 !== 2$/);
  });

  it("keeps only the last TAIL_CHARS of a long output", async () => {
    const result = await runTests(
      ctx(quality({ test: node("process.stdout.write('x'.repeat(9000)); process.exit(2)") })),
    );
    expect(result.checks[0]?.output_tail).toHaveLength(TAIL_CHARS);
  });

  it("a missing binary is exit 127, not a crash", async () => {
    const result = await runTests(ctx(quality({ test: ["definitely-not-a-binary-xyz"] })));
    expect(result.checks[0]?.returncode).toBe(127);
  });

  it("an unconfigured suite is skipped and says how to configure it", async () => {
    const result = await runTests(ctx(null));
    expect(result.passed).toBe(true);
    expect(result.checks[0]).toMatchObject({ skipped: true, command: "(not configured)" });
    expect(result.checks[0]?.output_tail).toMatch(/set quality\.test in the config/);
  });
});

describe("runQuality", () => {
  it("runs every block and collects ALL failures in one pass", async () => {
    const result = await runQuality(
      ctx(
        quality({
          test: node("process.exit(0)"),
          lint: node("console.log('lint broke'); process.exit(1)"),
          typecheck: node("console.log('type broke'); process.exit(2)"),
        }),
      ),
    );
    expect(result.checks.map((c) => c.name)).toEqual(["test", "lint", "typecheck", "build"]);
    expect(result.passed).toBe(false);
    expect(result.failures).toHaveLength(2);
    expect(result.checks[3]?.skipped).toBe(true);
  });
});

describe("asEnvelope", () => {
  it("shapes a red result as a VerifyOutput the builder is handed", async () => {
    const result = await runTests(ctx(quality({ test: node("process.exit(1)") })));
    expect(asEnvelope(result, "tests")).toMatchObject({
      status: "fail",
      summary: "tests: 1 of 1 check(s) failed",
      passed: false,
      failures: result.failures,
      notes_for_next_agent: expect.stringContaining("verbatim"),
    });
  });

  it("shapes a green result as a success", async () => {
    const result = await runTests(ctx(quality({ test: node("0") })));
    expect(asEnvelope(result, "tests")).toMatchObject({
      status: "success",
      summary: "tests: all 1 check(s) passed",
      notes_for_next_agent: "",
    });
  });
});
