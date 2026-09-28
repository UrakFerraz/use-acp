import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface QualityCheck {
  name: string;
  command: string;
  returncode: number;
  passed: boolean;
  durationMs: number;
  outputArtifact: string;
  outputTail: string;
}

export interface QualityResult {
  passed: boolean;
  checks: QualityCheck[];
  failures: string[];
  artifacts: string[];
}

interface FactoryConfig {
  testCommand?: string;
}

/** Reads `.factory/config.json`'s testCommand, tolerating a missing or malformed file. */
function configuredTestCommand(workspace: string): string | undefined {
  const path = join(workspace, ".factory", "config.json");
  if (!existsSync(path)) return undefined;
  try {
    const config = JSON.parse(readFileSync(path, "utf8")) as FactoryConfig;
    return typeof config.testCommand === "string" ? config.testCommand : undefined;
  } catch {
    return undefined; // malformed config falls through to package-manager detection
  }
}

/**
 * Picks the command to run tests with. FACTORY_TEST_CMD (an explicit operator override) beats
 * .factory/config.json (a per-repo setting) beats guessing from the lockfile present, so a repo
 * with no configuration at all still gets a reasonable default.
 */
export function testCommand(workspace: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env.FACTORY_TEST_CMD) return env.FACTORY_TEST_CMD;

  const configured = configuredTestCommand(workspace);
  if (configured) return configured;

  if (existsSync(join(workspace, "pnpm-lock.yaml"))) return "pnpm test --run";
  if (existsSync(join(workspace, "yarn.lock"))) return "yarn test";
  if (existsSync(join(workspace, "package-lock.json"))) return "npm test";
  return "npm test";
}

const TAIL_LENGTH = 4000;

export interface RunCommandSpec {
  name: string;
  command: string;
  timeoutMs: number;
  cwd: string;
  logDir: string;
  signal?: AbortSignal;
}

/**
 * Runs one shell command to completion (or until it times out / can't be spawned), capturing
 * its combined stdout+stderr to a log file and returning a tail for quick inspection. `shell:
 * true` is intentional: `command` is an operator-supplied full command line (e.g. from
 * FACTORY_TEST_CMD), not agent-controlled input, so shell interpretation is what's wanted here
 * (pipes, env expansion), unlike git.ts's execFile which never sees untrusted-shaped input.
 */
export function runCommand(spec: RunCommandSpec): Promise<QualityCheck> {
  return new Promise((resolve) => {
    mkdirSync(spec.logDir, { recursive: true });
    const logPath = join(spec.logDir, "command.log");
    const started = Date.now();
    let output = "";
    let settled = false;

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    spec.signal?.addEventListener("abort", onAbort);

    const timer = setTimeout(() => controller.abort(), spec.timeoutMs);
    let timedOut = false;
    controller.signal.addEventListener("abort", () => {
      timedOut = true;
    });

    const finish = (returncode: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      spec.signal?.removeEventListener("abort", onAbort);
      writeFileSync(logPath, output);
      const durationMs = Date.now() - started;
      resolve({
        name: spec.name,
        command: spec.command,
        returncode,
        passed: returncode === 0,
        durationMs,
        outputArtifact: logPath,
        outputTail: output.slice(-TAIL_LENGTH),
      });
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(spec.command, { cwd: spec.cwd, shell: true, signal: controller.signal });
    } catch {
      finish(127);
      return;
    }

    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });

    child.on("error", (error: NodeJS.ErrnoException) => {
      // ENOENT means the command itself couldn't be found/spawned (bad shell, missing binary);
      // an abort-triggered error is really a timeout, coded 124 to match a shell timeout(1).
      if (timedOut) finish(124);
      else finish(error.code === "ENOENT" ? 127 : 1);
    });

    child.on("close", (code, signal) => {
      if (timedOut) finish(124);
      else finish(code ?? (signal ? 1 : 0));
    });
  });
}

export interface RunTestsContext {
  workspace: string;
  sessionDir: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const DEFAULT_TEST_TIMEOUT_MS = 5 * 60 * 1000;

/** Runs the workspace's test command and wraps it as a single-check QualityResult. */
export async function runTests(ctx: RunTestsContext): Promise<QualityResult> {
  const command = testCommand(ctx.workspace, ctx.env ?? process.env);
  const logDir = join(ctx.sessionDir, "context_handoff", "quality", "01_test");
  const check = await runCommand({
    name: "test",
    command,
    timeoutMs: ctx.timeoutMs ?? DEFAULT_TEST_TIMEOUT_MS,
    cwd: ctx.workspace,
    logDir,
    signal: ctx.signal,
  });

  return {
    passed: check.passed,
    checks: [check],
    failures: check.passed ? [] : [`${check.name}: exit code ${check.returncode}`],
    artifacts: [check.outputArtifact],
  };
}

/** Shapes a QualityResult as the envelope a test phase reports. */
export function asEnvelope(
  result: QualityResult,
  what: string,
): {
  status: "success" | "fail";
  passed: boolean;
  failures: string[];
  summary: string;
  artifacts: string[];
} {
  return {
    status: result.passed ? "success" : "fail",
    passed: result.passed,
    failures: result.failures,
    summary: result.passed ? `${what}: passed` : `${what}: failed (${result.failures.join("; ")})`,
    artifacts: result.artifacts,
  };
}
