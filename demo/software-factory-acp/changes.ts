import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Changes } from "./data-types.ts";
import {
  diffCounts,
  diffFiles,
  diffStat,
  diffText,
  type Git,
  isDirty,
  isRepo,
  mergeBase,
  refExists,
  rev,
  shortSha,
  untrackedFiles,
} from "./git.ts";

/**
 * Deterministic change capture: what was built, straight from git (upstream's changes.py).
 *
 * "What changed since main" is not a judgement call -- it is two git commands and a
 * subtraction. So it is code, and an agent is only handed the result. The base is resolved, not
 * assumed: off the base branch the diff covers the whole branch plus the working tree; on it, the
 * uncommitted tree; and on a clean tree, the last commit. Whichever it picked rides along in
 * `BaseRef.reason`, so the trace never leaves you guessing what a diff was measured against.
 */

export const DIFF_FILENAME = "changes.diff";

export interface ChangeCapture {
  /** the ref the work is measured against */
  base?: string;
  /** the diff artifact is truncated past this */
  max_diff_lines?: number;
  /** a brand-new file is part of the change */
  include_untracked?: boolean;
}

export interface BaseRef {
  /** what was asked for: "main", or a pinned sha */
  ref: string;
  /** the commit actually diffed against */
  commit: string;
  reason: string;
}

export interface ChangeSet {
  base: BaseRef;
  files: string[];
  untracked: string[];
  insertions: number;
  deletions: number;
  stat: string;
  diff_path: string;
  truncated: boolean;
}

/** Display form: a named ref as itself, a pinned raw sha shortened. */
export function baseLabel(base: BaseRef): string {
  return /^[0-9a-f]{40}$/.test(base.ref) ? base.ref.slice(0, 7) : base.ref;
}

export function isEmpty(changes: ChangeSet): boolean {
  return changes.files.length === 0 && changes.untracked.length === 0;
}

/** Picks the commit the work is measured from, and records why that one. */
export async function resolveBase(git: Git, ref: string): Promise<BaseRef> {
  if (!(await isRepo(git))) {
    throw new Error(
      "not a git repository -- change capture needs one. Run `git init` in the repo root before running an ADW that documents a change.",
    );
  }
  if (!(await refExists(git, ref))) {
    throw new Error(
      `base ref "${ref}" does not exist in this repository -- pass --base with a ref that does (e.g. --base master, --base HEAD~1).`,
    );
  }
  const commit = (await mergeBase(git, ref, "HEAD")) ?? ref;
  const base: BaseRef = { ref, commit, reason: "" };
  const label = baseLabel(base);
  if ((await shortSha(git, commit)) !== (await shortSha(git, "HEAD"))) {
    base.reason = `HEAD is ahead of ${label} -- diffing every commit since, plus the working tree`;
  } else if (await isDirty(git)) {
    base.reason = `HEAD is on ${label} -- diffing the uncommitted working tree`;
  } else if (await refExists(git, "HEAD~1")) {
    base.commit = (await rev(git, "HEAD~1")) ?? commit;
    base.reason = `HEAD is on ${label} with a clean tree -- falling back to the last commit`;
  } else {
    base.reason = `HEAD is on ${label} with a clean tree and no parent commit`;
  }
  return base;
}

/** Diffs the working tree against the resolved base and writes the evidence into context_handoff/. */
export async function capture(
  git: Git,
  contextHandoffDir: string,
  params: ChangeCapture = {},
): Promise<ChangeSet> {
  const base = await resolveBase(git, params.base ?? "main");
  const maxLines = params.max_diff_lines ?? 2000;
  const files = await diffFiles(git, base.commit);
  const untracked = params.include_untracked === false ? [] : await untrackedFiles(git);
  const { insertions, deletions } = await diffCounts(git, base.commit);
  const stat = (await diffStat(git, base.commit)).trimEnd();

  let text = await diffText(git, base.commit);
  const lines = text.split("\n");
  const truncated = lines.length > maxLines;
  if (truncated) {
    text = `${lines.slice(0, maxLines).join("\n")}\n\n[truncated at ${maxLines} lines of ${lines.length} -- run \`git diff ${base.commit}\` for the rest]`;
  }

  // Untracked files are absent from `git diff` by construction, so they are named here rather
  // than silently missing from the record. The reader can open any of them.
  const untrackedBlock = untracked.length ? untracked.map((f) => `  ${f}`).join("\n") : "  (none)";
  mkdirSync(contextHandoffDir, { recursive: true });
  const diffPath = join(contextHandoffDir, DIFF_FILENAME);
  writeFileSync(
    diffPath,
    [
      `# changes since ${baseLabel(base)} @ ${(await shortSha(git, base.commit)) ?? base.commit}`,
      `# ${base.reason}`,
      `# +${insertions} -${deletions} across ${files.length} tracked file(s)`,
      "",
      `## stat\n${stat || "  (no tracked changes)"}`,
      "",
      `## untracked files\n${untrackedBlock}`,
      "",
      `## diff\n${text}`,
      "",
    ].join("\n"),
  );

  return { base, files, untracked, insertions, deletions, stat, diff_path: diffPath, truncated };
}

/** Wraps a captured change so an agent can be handed it directly. */
export function asEnvelope(changes: ChangeSet, notes = ""): Changes {
  const total = changes.files.length + changes.untracked.length;
  return {
    status: "success",
    summary: `${total} file(s) changed since ${baseLabel(changes.base)} (+${changes.insertions} -${changes.deletions})`,
    artifacts: [changes.diff_path],
    notes_for_next_agent: notes,
    base: `${baseLabel(changes.base)} @ ${changes.base.commit.slice(0, 7)} -- ${changes.base.reason}`,
    changed_files: [...changes.files, ...changes.untracked],
    insertions: changes.insertions,
    deletions: changes.deletions,
    stat: changes.stat,
    diff_path: changes.diff_path,
  };
}
