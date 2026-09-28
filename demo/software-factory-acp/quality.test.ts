import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { asEnvelope, runCommand, runTests, testCommand } from "./quality.ts";

let workspace: string;
let sessionDir: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "factory-quality-ws-"));
  sessionDir = mkdtempSync(join(tmpdir(), "factory-quality-session-"));
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
  rmSync(sessionDir, { recursive: true, force: true });
});

describe("testCommand", () => {
  it("prefers FACTORY_TEST_CMD over everything else", () => {
    writeFileSync(join(workspace, "pnpm-lock.yaml"), "");
    expect(testCommand(workspace, { FACTORY_TEST_CMD: "custom test" })).toBe("custom test");
  });

  it("prefers .factory/config.json's testCommand over lockfile detection", () => {
    mkdirSync(join(workspace, ".factory"), { recursive: true });
    writeFileSync(
      join(workspace, ".factory", "config.json"),
      JSON.stringify({ testCommand: "make test" }),
    );
    writeFileSync(join(workspace, "pnpm-lock.yaml"), "");
    expect(testCommand(workspace, {})).toBe("make test");
  });

  it("tolerates a malformed config.json and falls through to lockfile detection", () => {
    mkdirSync(join(workspace, ".factory"), { recursive: true });
    writeFileSync(join(workspace, ".factory", "config.json"), "{not json");
    writeFileSync(join(workspace, "yarn.lock"), "");
    expect(testCommand(workspace, {})).toBe("yarn test");
  });

  it("detects pnpm, yarn and npm by lockfile", () => {
    writeFileSync(join(workspace, "pnpm-lock.yaml"), "");
    expect(testCommand(workspace, {})).toBe("pnpm test --run");
  });

  it("defaults to npm test with no lockfile at all", () => {
    expect(testCommand(workspace, {})).toBe("npm test");
  });
});

describe("runCommand", () => {
  it("reports a passing command", async () => {
    const check = await runCommand({
      name: "ok",
      command: "echo hello",
      timeoutMs: 5000,
      cwd: workspace,
      logDir: join(sessionDir, "ok"),
    });
    expect(check.passed).toBe(true);
    expect(check.returncode).toBe(0);
    expect(check.outputTail).toContain("hello");
    expect(existsSync(check.outputArtifact)).toBe(true);
    expect(readFileSync(check.outputArtifact, "utf8")).toContain("hello");
  });

  it("reports a failing command's exit code", async () => {
    const check = await runCommand({
      name: "fail",
      command: "exit 3",
      timeoutMs: 5000,
      cwd: workspace,
      logDir: join(sessionDir, "fail"),
    });
    expect(check.passed).toBe(false);
    expect(check.returncode).toBe(3);
  });

  it("uses exit code 127 for a command that doesn't exist", async () => {
    const check = await runCommand({
      name: "missing",
      command: "definitely-not-a-real-command-xyz",
      timeoutMs: 5000,
      cwd: workspace,
      logDir: join(sessionDir, "missing"),
    });
    expect(check.returncode).toBe(127);
    expect(check.passed).toBe(false);
  });

  it("uses exit code 124 when the command times out", async () => {
    const check = await runCommand({
      name: "slow",
      command: "sleep 5",
      timeoutMs: 100,
      cwd: workspace,
      logDir: join(sessionDir, "slow"),
    });
    expect(check.returncode).toBe(124);
    expect(check.passed).toBe(false);
  }, 10000);

  it("tails only the last 4000 characters of a long output", async () => {
    const check = await runCommand({
      name: "long",
      command: "node -e \"process.stdout.write('x'.repeat(5000))\"",
      timeoutMs: 5000,
      cwd: workspace,
      logDir: join(sessionDir, "long"),
    });
    expect(check.outputTail.length).toBe(4000);
    expect(readFileSync(check.outputArtifact, "utf8").length).toBe(5000);
  });
});

describe("runTests", () => {
  it("runs the resolved test command and logs under context_handoff/quality/01_test", async () => {
    const result = await runTests({
      workspace,
      sessionDir,
      env: { FACTORY_TEST_CMD: "echo all good" },
      timeoutMs: 5000,
    });
    expect(result.passed).toBe(true);
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0]?.outputArtifact).toBe(
      join(sessionDir, "context_handoff", "quality", "01_test", "command.log"),
    );
  });

  it("reports a failure list when the test command fails", async () => {
    const result = await runTests({
      workspace,
      sessionDir,
      env: { FACTORY_TEST_CMD: "exit 1" },
      timeoutMs: 5000,
    });
    expect(result.passed).toBe(false);
    expect(result.failures[0]).toContain("exit code 1");
  });
});

describe("asEnvelope", () => {
  it("reports success when the quality result passed", async () => {
    const result = await runTests({ workspace, sessionDir, env: { FACTORY_TEST_CMD: "true" } });
    const envelope = asEnvelope(result, "unit tests");
    expect(envelope.status).toBe("success");
    expect(envelope.summary).toBe("unit tests: passed");
  });

  it("reports fail with the failure reasons in the summary", async () => {
    const result = await runTests({ workspace, sessionDir, env: { FACTORY_TEST_CMD: "false" } });
    const envelope = asEnvelope(result, "unit tests");
    expect(envelope.status).toBe("fail");
    expect(envelope.summary).toContain("unit tests: failed");
  });
});
