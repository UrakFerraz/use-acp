import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { QualityConfig } from "./config.ts";
import type { Verify } from "./data-types.ts";

/**
 * Deterministic lint, typecheck, build and test blocks (upstream's quality.py template).
 *
 * A known command is not a judgement call. Anything whose invocation you can write down belongs
 * here as code -- it runs in milliseconds, costs nothing, and returns the same answer every time.
 * Agents are for the parts that need reading and deciding.
 *
 * Commands come from the config's `quality:` section as argv lists (never shell strings: no
 * quoting bugs, no injection), or, left out, from the workspace's own package.json scripts. A
 * block with neither is skipped and says so, rather than a placeholder that silently passes.
 */

export type QualityOperation = "test" | "lint" | "typecheck" | "build";
export const QUALITY_OPERATIONS: QualityOperation[] = ["test", "lint", "typecheck", "build"];

/**
 * How much of a failing command's output rides back inside the envelope: enough for a builder to
 * act on without opening the artifact, bounded so a runaway stack trace can't swamp its context.
 */
export const TAIL_CHARS = 4000;

export interface QualityCheckResult {
  name: QualityOperation;
  command: string;
  returncode: number;
  passed: boolean;
  /** No command configured or detected for this block */
  skipped: boolean;
  duration_seconds: number;
  output_artifact: string;
  /** The tail of stdout+stderr, verbatim and unparsed. The full log is at output_artifact. */
  output_tail: string;
}

export interface QualityResult {
  passed: boolean;
  checks: QualityCheckResult[];
  failures: string[];
  artifacts: string[];
}

export interface QualityContext {
  workspace: string;
  /** Where this check's command.log goes, e.g. <context_handoff>/quality/05_test */
  logDir(name: QualityOperation): string;
  config?: QualityConfig | null;
  signal?: AbortSignal;
  /** Called once per check, so the runner can trace it as a `quality:<name>` tool_call */
  onCheck?(result: QualityCheckResult, span: { startedAt: string; endedAt: string }): void;
  env?: NodeJS.ProcessEnv;
}

type Commands = Record<QualityOperation, string[] | null>;

/** Which package manager the workspace uses, by its lockfile. */
function packageManager(workspace: string): string {
  if (existsSync(join(workspace, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(workspace, "yarn.lock"))) return "yarn";
  if (existsSync(join(workspace, "bun.lock")) || existsSync(join(workspace, "bun.lockb"))) {
    return "bun";
  }
  return "npm";
}

/**
 * The quality commands a workspace's package.json scripts imply. `lint:ci` wins over `lint`,
 * since a plain `lint` is often an autofixer, and a check should report, not rewrite.
 */
export function detectQuality(workspace: string): Commands {
  const commands: Commands = { test: null, lint: null, typecheck: null, build: null };
  const path = join(workspace, "package.json");
  if (!existsSync(path)) return commands;
  let scripts: Record<string, unknown> = {};
  try {
    scripts =
      (JSON.parse(readFileSync(path, "utf8")) as { scripts?: Record<string, unknown> }).scripts ??
      {};
  } catch {
    return commands;
  }
  const pm = packageManager(workspace);
  const pick = (...names: string[]) => names.find((n) => typeof scripts[n] === "string");
  const run = (script: string | undefined) => (script ? [pm, "run", script] : null);
  commands.test = run(pick("test"));
  commands.lint = run(pick("lint:ci", "lint"));
  commands.typecheck = run(pick("typecheck", "type-check", "tsc"));
  commands.build = run(pick("build"));
  return commands;
}

/** The config's commands, falling back block by block to what the workspace implies. */
export function qualityCommands(ctx: Pick<QualityContext, "workspace" | "config">): Commands {
  const detected = detectQuality(ctx.workspace);
  const configured = ctx.config;
  return {
    test: configured?.test ?? detected.test,
    lint: configured?.lint ?? detected.lint,
    typecheck: configured?.typecheck ?? detected.typecheck,
    build: configured?.build ?? detected.build,
  };
}

/** Shell-style display of an argv, for the trace and the log. */
function display(argv: string[]): string {
  return argv
    .map((a) => (/^[\w./:=@+-]+$/.test(a) ? a : `'${a.replaceAll("'", "'\\''")}'`))
    .join(" ");
}

export interface Spawned {
  returncode: number;
  stdout: string;
  stderr: string;
}

/** Runs one argv to completion: its exit code (124 on timeout, 127 if missing) and output. */
export function runArgv(
  argv: string[],
  cwd: string,
  timeoutSeconds: number,
  env: NodeJS.ProcessEnv = process.env,
  signal?: AbortSignal,
): Promise<Spawned> {
  return spawnArgv(argv, cwd, timeoutSeconds, env, signal);
}

function spawnArgv(
  argv: string[],
  cwd: string,
  timeoutSeconds: number,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<Spawned> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const finish = (returncode: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (timedOut) stderr += `\nTimed out after ${timeoutSeconds}s.`;
      resolve({ returncode, stdout, stderr });
    };
    const [bin, ...args] = argv;
    // The operator's own environment, so `pnpm`, `bun`, `uv` resolve exactly as in their
    // terminal. CI=1 keeps watch-mode runners (vitest, jest) to a single run.
    const child = spawn(bin ?? "", args, { cwd, env: { ...env, CI: "1" }, signal });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutSeconds * 1000);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      // A missing binary lands here as exit 127 with the real message -- no pre-flight probe.
      stderr += String(error.message);
      finish(error.code === "ENOENT" ? 127 : 1);
    });
    child.on("close", (code) => finish(timedOut ? 124 : (code ?? 1)));
  });
}

async function runCheck(ctx: QualityContext, name: QualityOperation): Promise<QualityCheckResult> {
  const argv = qualityCommands(ctx)[name];
  const dir = ctx.logDir(name);
  mkdirSync(dir, { recursive: true });
  const outputArtifact = join(dir, "command.log");
  const startedAt = new Date().toISOString();

  if (!argv || argv.length === 0) {
    const note = `no ${name} command: set quality.${name} in the config, or add a "${name}" script to package.json`;
    writeFileSync(outputArtifact, `${note}\n`);
    const skipped: QualityCheckResult = {
      name,
      command: "(not configured)",
      returncode: 0,
      passed: true,
      skipped: true,
      duration_seconds: 0,
      output_artifact: outputArtifact,
      output_tail: note,
    };
    ctx.onCheck?.(skipped, { startedAt, endedAt: startedAt });
    return skipped;
  }

  const command = display(argv);
  const timeout =
    name === "test"
      ? (ctx.config?.test_timeout_seconds ?? 600)
      : (ctx.config?.timeout_seconds ?? 120);
  const clock = performance.now();
  const { returncode, stdout, stderr } = await spawnArgv(
    argv,
    ctx.workspace,
    timeout,
    ctx.env ?? process.env,
    ctx.signal,
  );
  const duration = (performance.now() - clock) / 1000;
  writeFileSync(
    outputArtifact,
    `$ ${command}\nexit: ${returncode}\nduration_seconds: ${duration.toFixed(3)}\n\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}\n`,
  );
  const result: QualityCheckResult = {
    name,
    command,
    returncode,
    passed: returncode === 0,
    skipped: false,
    duration_seconds: duration,
    output_artifact: outputArtifact,
    output_tail: `${stdout}${stderr}`.slice(-TAIL_CHARS),
  };
  ctx.onCheck?.(result, { startedAt, endedAt: new Date().toISOString() });
  return result;
}

/**
 * A failure is the command, its exit code and what it actually printed -- everything a builder
 * needs to repair without opening a log or being told what the error "means" by a parser.
 */
function failureOf(check: QualityCheckResult): string {
  return `${check.name}: \`${check.command}\` exited ${check.returncode}\n${check.output_tail}`.trimEnd();
}

function aggregate(checks: QualityCheckResult[]): QualityResult {
  const failures = checks.filter((c) => !c.passed).map(failureOf);
  return {
    passed: failures.length === 0,
    checks,
    failures,
    artifacts: checks.map((c) => c.output_artifact),
  };
}

/**
 * The test suite alone -- the deterministic test phase. This is what replaces a tester agent
 * once the command is written down; a failure still reaches the builder through `asEnvelope`.
 */
export async function runTests(ctx: QualityContext): Promise<QualityResult> {
  return aggregate([await runCheck(ctx, "test")]);
}

/**
 * Every block, collecting ALL failures: one pass tells you everything. A failing block does NOT
 * fail the phase -- the runner did its job, the CODE is what failed. Hand the result to the
 * builder and let the bounded repair loop decide the run's fate.
 */
export async function runQuality(ctx: QualityContext): Promise<QualityResult> {
  const checks: QualityCheckResult[] = [];
  for (const name of QUALITY_OPERATIONS) checks.push(await runCheck(ctx, name));
  return aggregate(checks);
}

/** Wraps a deterministic result so an agent can be handed it directly. */
export function asEnvelope(result: QualityResult, what: string): Verify {
  return {
    status: result.passed ? "success" : "fail",
    summary: result.passed
      ? `${what}: all ${result.checks.length} check(s) passed`
      : `${what}: ${result.failures.length} of ${result.checks.length} check(s) failed`,
    artifacts: result.artifacts,
    notes_for_next_agent: result.passed
      ? ""
      : "Fix every failure below. The output is verbatim from the command -- trust it over any summary.",
    passed: result.passed,
    failures: result.failures,
  };
}
