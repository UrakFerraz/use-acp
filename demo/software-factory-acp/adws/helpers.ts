import { baseLabel, type ChangeSet, isEmpty } from "../changes.ts";
import type { QualityResult } from "../quality.ts";
import type { PhaseHandle } from "../runner.ts";
import type { AdwEnv, AdwInput } from "./types.ts";

/**
 * The pieces every upstream ADW repeats: the engineer's request phase, the quality verdict log,
 * the commit in the agent's own words, and the change-capture log.
 */

export const DOCUMENT_NOTES =
  "Read diff_path in full before writing. Document only what the diff shows, then copy the " +
  "write-up into app_docs/ as your task describes.";

export const TEST_DESCRIPTION =
  "Run the suite -- a known command, so code runs it and no agent has to rediscover it";

/** Phase 1 of every ADW: capture the incoming ask, as the engineer's own phase. */
export function request(
  env: AdwEnv,
  input: AdwInput,
  extra: Record<string, unknown> = {},
  description = "Capture the incoming ask",
): Promise<void> {
  return env.run.phase(
    { name: "request", kind: "engineer", owner: env.run.engineer, description },
    async (ph) => ph.log({ input: input.prompt, ...extra }),
  );
}

/** Logs a deterministic block's verdict -- the same shape every ADW uses. */
export function record(ph: PhaseHandle, result: QualityResult): void {
  const passed = result.checks.filter((check) => check.passed).length;
  // A block with no command "passes" by doing nothing: say so, don't count it as a pass
  const ran = result.checks.filter((check) => !check.skipped);
  const skipped = result.checks.length - ran.length;
  const ranPassed = ran.filter((check) => check.passed).length;
  ph.phase.summary =
    ran.length === 0
      ? "no checks configured"
      : `${ranPassed}/${ran.length} passed${skipped ? ` · ${skipped} not configured` : ""}`;
  ph.log({
    passed: result.passed,
    checks: `${passed}/${result.checks.length}`,
    artifacts: result.artifacts.join(", "),
  });
}

/** Commits what the preceding phase produced, in that agent's own words. */
export async function commit(
  env: AdwEnv,
  ph: PhaseHandle,
  envelope: { commit_message?: string; summary: string },
): Promise<void> {
  const message = envelope.commit_message || `sssf(${env.run.adwId}): ${envelope.summary}`;
  const sha = await env.run.commit(message);
  ph.phase.summary = `committed ${sha}: ${message}`;
  ph.log({ sha, message });
}

/** Logs a captured change, and refuses an empty one: there is nothing to document. */
export function logChanges(ph: PhaseHandle, changes: ChangeSet, emptyMessage: string): void {
  ph.phase.summary = `${changes.files.length + changes.untracked.length} file(s), +${changes.insertions} -${changes.deletions}`;
  ph.log({
    base: `${baseLabel(changes.base)} @ ${changes.base.commit.slice(0, 7)}`,
    reason: changes.base.reason,
    files: changes.files.length + changes.untracked.length,
    lines: `+${changes.insertions} -${changes.deletions}`,
    diff: changes.diff_path,
  });
  if (isEmpty(changes)) {
    throw new Error(
      `nothing changed since ${baseLabel(changes.base)} (${changes.base.reason}) -- ${emptyMessage}`,
    );
  }
}
