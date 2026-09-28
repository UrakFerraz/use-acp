import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

/**
 * Gates are how "code disposes": an agent's envelope makes claims, and a gate checks each claim
 * against the filesystem (or the envelope's own internal consistency) rather than trusting it.
 */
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
    return this.checks.every((c) => c.ok);
  }
}

export interface GateContext {
  workspace: string;
}

export interface Gate {
  name: string;
  run(envelope: Record<string, unknown>, ctx: GateContext): GateReport | Promise<GateReport>;
}

/** Resolves a path an envelope reports against the workspace, leaving absolute paths as-is. */
function resolvePath(ctx: GateContext, path: string): string {
  return isAbsolute(path) ? path : join(ctx.workspace, path);
}

function artifactPaths(envelope: Record<string, unknown>): string[] {
  const artifacts = envelope.artifacts;
  return Array.isArray(artifacts)
    ? artifacts.filter((a): a is string => typeof a === "string")
    : [];
}

/** Every path an envelope claims as an artifact must actually exist. */
export const artifactsExist: Gate = {
  name: "artifacts_exist",
  run(envelope, ctx) {
    const report = new GateReport();
    for (const artifact of artifactPaths(envelope)) {
      const resolved = resolvePath(ctx, artifact);
      report.check(artifact, existsSync(resolved), existsSync(resolved) ? "" : "file not found");
    }
    return report;
  },
};

/** An artifact that exists but is empty is as good as not having built it. */
export const filesNonEmpty: Gate = {
  name: "files_non_empty",
  run(envelope, ctx) {
    const report = new GateReport();
    for (const artifact of artifactPaths(envelope)) {
      const resolved = resolvePath(ctx, artifact);
      if (!existsSync(resolved)) continue; // artifactsExist already reports this
      const size = statSync(resolved).size;
      report.check(artifact, size > 0, size > 0 ? "" : "file is empty");
    }
    return report;
  },
};

/** Any artifact ending in .json must actually be parseable JSON. */
export const jsonParses: Gate = {
  name: "json_parses",
  run(envelope, ctx) {
    const report = new GateReport();
    for (const artifact of artifactPaths(envelope)) {
      if (!artifact.endsWith(".json")) continue;
      const resolved = resolvePath(ctx, artifact);
      if (!existsSync(resolved)) continue; // artifactsExist already reports this
      try {
        JSON.parse(readFileSync(resolved, "utf8"));
        report.check(artifact, true);
      } catch {
        report.check(artifact, false, "not valid JSON");
      }
    }
    return report;
  },
};

/**
 * Every file a build/document envelope claims to have changed must exist. This is a best-effort
 * check without git (this module can't shell out), so it only catches an agent that reported a
 * file it never actually touched — a real diff comparison happens where git IS available.
 */
export const diffMatchesClaims: Gate = {
  name: "diff_matches_claims",
  run(envelope, ctx) {
    const report = new GateReport();
    const changed = envelope.changed_files;
    if (!Array.isArray(changed)) return report;
    for (const file of changed) {
      if (typeof file !== "string") continue;
      const resolved = resolvePath(ctx, file);
      report.check(file, existsSync(resolved), existsSync(resolved) ? "" : "claimed but not found");
    }
    return report;
  },
};

interface ReviewFinding {
  met?: boolean;
}

/** A review's approved flag must actually agree with its own findings and blocking list. */
export const verdictConsistent: Gate = {
  name: "verdict_consistent",
  run(envelope) {
    const report = new GateReport();
    if (!("approved" in envelope)) return report; // not a review envelope; nothing to check

    const approved = envelope.approved === true;
    const blocking = Array.isArray(envelope.blocking) ? envelope.blocking : [];
    const findings = Array.isArray(envelope.findings) ? (envelope.findings as ReviewFinding[]) : [];
    const allMet = findings.every((f) => f.met !== false);
    const shouldBeApproved = blocking.length === 0 && allMet;

    report.check(
      "approved",
      approved === shouldBeApproved,
      approved === shouldBeApproved
        ? ""
        : approved
          ? "approved=true but blocking items or unmet findings remain"
          : "approved=false but nothing is blocking and every finding is met",
    );
    return report;
  },
};
