import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

/**
 * Validation gates: verify the envelope's CLAIMS, never guesses (upstream's gates.py).
 *
 * A gate is `run(envelope, ctx) -> GateReport` -- one check per item it looked at. Violations are
 * derived from the failed checks and sent back to the SAME agent session as a correction. Every
 * check is recorded either way, so a green gate says WHAT it verified instead of only that it
 * passed. Gates check what is mechanically checkable; plan quality is a reviewer's job.
 */

/** One thing a gate looked at, and what it found ("exists, 2.1KB", "exit 0"). */
export interface GateCheck {
  item: string;
  ok: boolean;
  note: string;
}

export class GateReport {
  checks: GateCheck[] = [];

  check(item: string, ok: boolean, note = ""): this {
    this.checks.push({ item, ok, note });
    return this;
  }

  get violations(): string[] {
    return this.checks.filter((c) => !c.ok).map((c) => `${c.item}: ${c.note || "failed"}`);
  }

  get passed(): boolean {
    return this.violations.length === 0;
  }
}

export interface GateContext {
  workspace: string;
  /** Titles of the tool calls the agent made in this phase so far (`strapi: update_page`) */
  toolCalls?: readonly string[];
}

export interface Gate {
  /** The name the trace records: artifacts_exist, verdict_consistent, ... */
  name: string;
  run(envelope: Record<string, unknown>, ctx: GateContext): GateReport | Promise<GateReport>;
}

/** Command output kept as evidence on a failure */
const TAIL_CHARS = 1000;

/** Resolves a path an envelope reports against the workspace, leaving absolute paths as-is. */
function resolvePath(ctx: GateContext, path: string): string {
  return isAbsolute(path) ? path : join(ctx.workspace, path);
}

function size(path: string): string {
  const n = statSync(path).size;
  return n < 1024 ? `${n}B` : `${(n / 1024).toFixed(1)}KB`;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export const artifactsExist: Gate = {
  name: "artifacts_exist",
  run(envelope, ctx) {
    const report = new GateReport();
    for (const artifact of strings(envelope.artifacts)) {
      const path = resolvePath(ctx, artifact);
      const exists = existsSync(path);
      report.check(
        artifact,
        exists,
        exists ? `exists, ${size(path)}` : "declared artifact does not exist",
      );
    }
    return report;
  },
};

export const filesNonEmpty: Gate = {
  name: "files_non_empty",
  run(envelope, ctx) {
    const report = new GateReport();
    for (const artifact of strings(envelope.artifacts)) {
      const path = resolvePath(ctx, artifact);
      if (!existsSync(path) || !statSync(path).isFile()) continue; // artifacts_exist's job
      const empty = statSync(path).size === 0;
      report.check(artifact, !empty, empty ? "declared artifact is empty" : size(path));
    }
    return report;
  },
};

export const jsonParses: Gate = {
  name: "json_parses",
  run(envelope, ctx) {
    const report = new GateReport();
    for (const artifact of strings(envelope.artifacts)) {
      const path = resolvePath(ctx, artifact);
      if (!artifact.endsWith(".json") || !existsSync(path)) continue;
      try {
        const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
        report.check(artifact, true, `parses, ${Array.isArray(parsed) ? "list" : typeof parsed}`);
      } catch (error) {
        report.check(artifact, false, `declared JSON artifact does not parse: ${String(error)}`);
      }
    }
    return report;
  },
};

/** Every file claimed changed must exist on disk. */
export const diffMatchesClaims: Gate = {
  name: "diff_matches_claims",
  run(envelope, ctx) {
    const report = new GateReport();
    for (const file of strings(envelope.changed_files)) {
      const path = resolvePath(ctx, file);
      const exists = existsSync(path);
      report.check(
        file,
        exists,
        exists ? `exists, ${size(path)}` : "claimed changed file does not exist",
      );
    }
    return report;
  },
};

interface ReviewFinding {
  requirement?: string;
  met?: boolean;
}

/**
 * A review's verdict must agree with the findings it just wrote down. Nothing here judges the
 * code -- that is the reviewer's job. An approval that ships blocking items, or a rejection that
 * names no problem, is a claim the harness can refute without reading a line of the diff.
 */
export const verdictConsistent: Gate = {
  name: "verdict_consistent",
  run(envelope) {
    const report = new GateReport();
    const approved = envelope.approved === true;
    const blocking = strings(envelope.blocking);
    const findings = Array.isArray(envelope.findings) ? (envelope.findings as ReviewFinding[]) : [];
    const unmet = findings.filter((f) => f.met === false).map((f) => f.requirement ?? "?");

    report.check(
      "approved vs blocking",
      !(approved && blocking.length > 0),
      blocking.length === 0
        ? "no blocking items"
        : approved
          ? `${blocking.length} blocking item(s) while approved=true`
          : `${blocking.length} blocking item(s), not approved`,
    );
    report.check(
      "approved vs findings",
      !(approved && unmet.length > 0),
      unmet.length === 0
        ? "every requirement met"
        : approved
          ? `${unmet.length} unmet requirement(s) while approved=true`
          : `${unmet.length} unmet requirement(s), not approved`,
    );
    const supported = approved || blocking.length > 0 || unmet.length > 0;
    report.check(
      "rejection names a problem",
      supported,
      supported
        ? "verdict is supported"
        : "approved=false but no blocking item or unmet requirement was given",
    );
    return report;
  },
};

/** Gate factory: the given command (an argv, never a shell string) must exit 0. */
export function testsPass(argv: [string, ...string[]]): Gate {
  const command = argv.join(" ");
  return {
    name: `tests_pass(${command})`,
    run(_envelope, ctx) {
      return new Promise((resolve) => {
        execFile(
          argv[0],
          argv.slice(1),
          { cwd: ctx.workspace, maxBuffer: 32 * 1024 * 1024 },
          (error, stdout, stderr) => {
            const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
            let note = `exit ${code}`;
            if (code !== 0) note += `\n${`${stdout}${stderr}`.slice(-TAIL_CHARS)}`;
            resolve(new GateReport().check(command, code === 0, note));
          },
        );
      });
    },
  };
}
