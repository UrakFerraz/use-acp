import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  diffCounts,
  diffFiles,
  diffStat,
  diffText,
  type Git,
  isDirty,
  mergeBase,
  refExists,
  rev,
} from "./git.ts";

export interface ChangeCapture {
  base?: string;
  max_diff_lines?: number;
  include_untracked?: boolean;
}

export interface BaseRef {
  ref: string;
  commit: string;
  reason?: string;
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

/**
 * Picks what to diff against, mirroring SSSF's rule: prefer the merge-base with the configured
 * base branch (falling back main -> master -> HEAD~1 when none of those resolve), then decide
 * what's actually being compared —
 *   - the branch is ahead of that merge-base: diff the whole branch (working tree included),
 *     since that's everything this branch has done;
 *   - the tree is dirty with no branch commits yet: diff just the uncommitted changes;
 *   - otherwise (clean tree, no branch commits): fall back to the previous commit, so a run
 *     that made no changes still has *something* to report on.
 */
export async function resolveBase(git: Git, opts: ChangeCapture): Promise<BaseRef> {
  const requested = opts.base ?? "main";
  const candidates = opts.base ? [requested] : [requested, "master"];

  let baseRef: string | undefined;
  for (const candidate of candidates) {
    if (await refExists(git, candidate)) {
      baseRef = candidate;
      break;
    }
  }

  if (baseRef) {
    const base = await mergeBase(git, "HEAD", baseRef);
    if (base) {
      const head = await rev(git, "HEAD");
      if (head && head !== base) {
        return { ref: baseRef, commit: base, reason: "branch ahead of base" };
      }
      if (await isDirty(git)) {
        return { ref: baseRef, commit: base, reason: "dirty working tree" };
      }
      return { ref: baseRef, commit: base, reason: "clean tree, comparing to previous commit" };
    }
  }

  // No usable base branch: dirty tree diffs itself, otherwise fall back to the prior commit.
  if (await isDirty(git)) {
    const head = (await rev(git, "HEAD")) ?? "HEAD";
    return { ref: "HEAD", commit: head, reason: "dirty working tree" };
  }
  const previous = await rev(git, "HEAD~1");
  if (previous) {
    return { ref: "HEAD~1", commit: previous, reason: "clean tree, comparing to previous commit" };
  }
  const head = (await rev(git, "HEAD")) ?? "HEAD";
  return { ref: "HEAD", commit: head, reason: "no base branch and no previous commit available" };
}

const DEFAULT_MAX_DIFF_LINES = 2000;

/** Captures the diff for a run's handoff: what changed, how much, and the full text on disk. */
export async function capture(
  git: Git,
  sessionDir: string,
  opts: ChangeCapture = {},
): Promise<ChangeSet> {
  const base = await resolveBase(git, opts);
  const files = await diffFiles(git, base.commit);
  const stat = await diffStat(git, base.commit);
  const { insertions, deletions } = await diffCounts(git, base.commit);
  const fullDiff = await diffText(git, base.commit);

  const maxLines = opts.max_diff_lines ?? DEFAULT_MAX_DIFF_LINES;
  const lines = fullDiff.split("\n");
  const truncated = lines.length > maxLines;
  const diffContent = truncated ? lines.slice(0, maxLines).join("\n") : fullDiff;

  const handoffDir = join(sessionDir, "context_handoff");
  mkdirSync(handoffDir, { recursive: true });
  const diffPath = join(handoffDir, "changes.diff");
  writeFileSync(diffPath, diffContent);

  return {
    base,
    files,
    // Untracked files aren't part of a git diff; SSSF reports them separately so a build that
    // only adds new files still shows up as a real change.
    untracked: opts.include_untracked === false ? [] : await untrackedRelativeTo(git),
    insertions,
    deletions,
    stat,
    diff_path: diffPath,
    truncated,
  };
}

async function untrackedRelativeTo(git: Git): Promise<string[]> {
  const result = await git.run(["ls-files", "--others", "--exclude-standard"]);
  return result.stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Shapes a ChangeSet as the envelope the changes-capture phase reports to the next agent. */
export function asEnvelope(
  changeset: ChangeSet,
  notes: string,
): {
  status: "success";
  summary: string;
  base: string;
  changed_files: string[];
  insertions: number;
  deletions: number;
  stat: string;
  diff_path: string;
  notes_for_next_agent: string;
  artifacts: string[];
} {
  const allFiles = [...changeset.files, ...changeset.untracked];
  return {
    status: "success",
    summary: `${allFiles.length} file(s) changed (+${changeset.insertions}/-${changeset.deletions}) against ${changeset.base.ref}`,
    base: changeset.base.ref,
    changed_files: allFiles,
    insertions: changeset.insertions,
    deletions: changeset.deletions,
    stat: changeset.stat,
    diff_path: changeset.diff_path,
    notes_for_next_agent: notes,
    artifacts: [changeset.diff_path],
  };
}
