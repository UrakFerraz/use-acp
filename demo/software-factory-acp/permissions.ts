import { rm } from "node:fs/promises";
import type { RoleSpec, RosterSpec } from "./roster.ts";

/**
 * Turns a shell-style glob into a RegExp. `*` stays within a path segment (matches everything
 * except `/`), `**` crosses segments, and `?` matches exactly one non-`/` character — the same
 * three wildcards every gitignore-like pattern language supports, and no more, since a role's
 * `writes` list is meant to be readable at a glance.
 */
export function globToRegExp(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*" && pattern[i + 1] === "*" && pattern[i + 2] === "/") {
      // "**/" also matches zero directories (gitignore semantics), so "**/*.md" reaches a
      // root-level "x.md" too, not just files nested under at least one directory.
      out += "(?:.*/)?";
      i += 2; // consume the second '*' and the following '/'
    } else if (char === "*" && pattern[i + 1] === "*") {
      out += ".*";
      i++; // consume the second '*'
    } else if (char === "*") {
      out += "[^/]*";
    } else if (char === "?") {
      out += "[^/]";
    } else {
      out += char?.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

/**
 * Whether `path` matches `pattern`. A pattern ending in `/` names a directory: any path under
 * it (or the directory itself) matches, without requiring the caller to write `dir/**`. Every
 * other pattern is either an exact match or a glob.
 */
export function matches(path: string, pattern: string): boolean {
  if (pattern.endsWith("/")) {
    return path === pattern.slice(0, -1) || path.startsWith(pattern);
  }
  if (pattern === path) return true;
  return globToRegExp(pattern).test(path);
}

/**
 * Whether a role may write to `path`. Precedence, in order:
 *   1. alwaysWritable (e.g. `.factory/`) always wins, so a role can never lock itself out of
 *      its own scratch space even if `writes` or `protectedFiles` say otherwise.
 *   2. writes: naming a path here unlocks it even if protectedFiles also names it — an operator
 *      who explicitly grants a role write access to something meant that.
 *   3. protectedFiles blocks anything not already unlocked above.
 *   4. writes === null means unrestricted; writes === [] (or no match) means read-only.
 */
export function permitted(
  path: string,
  writes: string[] | null,
  protectedFiles: string[],
  alwaysWritable: string[],
): boolean {
  if (alwaysWritable.some((p) => matches(path, p))) return true;
  if (writes?.some((p) => matches(path, p))) return true;
  if (protectedFiles.some((p) => matches(path, p))) return false;
  return writes === null;
}

export type Snapshot = Record<string, string>;

/** The set of paths whose value differs (or exists on only one side) between two snapshots. */
export function changedPaths(before: Snapshot, after: Snapshot): string[] {
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...paths].filter((path) => before[path] !== after[path]);
}

export interface GitLike {
  run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }>;
}

/**
 * Snapshots the working tree as "what changed since HEAD": tracked changes (numstat gives an
 * insertions,deletions pair, which is enough to notice any modification) plus untracked files
 * (no meaningful stat, so just a marker value). Renames aren't specially handled — numstat
 * reports them as one path with a tab-separated old/new form, which is fine here since this
 * snapshot only needs to detect *that* something changed, not describe how.
 */
export async function snapshot(git: GitLike, _cwd: string): Promise<Snapshot> {
  const result: Snapshot = {};

  const tracked = await git.run(["diff", "HEAD", "--numstat"]);
  for (const line of tracked.stdout.split("\n")) {
    if (!line.trim()) continue;
    const [insertions, deletions, ...pathParts] = line.split("\t");
    const path = pathParts.join("\t");
    if (path) result[path] = `${insertions},${deletions}`;
  }

  const untracked = await git.run(["ls-files", "--others", "--exclude-standard"]);
  for (const line of untracked.stdout.split("\n")) {
    const path = line.trim();
    if (path) result[path] = "untracked";
  }

  return result;
}

export class PermissionBreach extends Error {
  outcomes: Record<string, string>;

  constructor(message: string, outcomes: Record<string, string>) {
    super(message);
    this.name = "PermissionBreach";
    this.outcomes = outcomes;
  }
}

/**
 * Checks what a role actually touched against what it was allowed to, rolling back anything
 * forbidden before reporting. Rollback always runs in full (even if a later path's rollback
 * would be moot after the breach is thrown) so the working tree never has "some but not all"
 * of a breach's forbidden edits left behind.
 *
 * Untracked-file deletion resolves paths against `process.cwd()`, so callers must run this
 * (or `chdir` first) from the same directory `git` operates in — matching how `git checkout`
 * below already resolves paths relative to the git process's own cwd.
 */
export async function enforce(
  git: GitLike,
  role: RoleSpec,
  roster: RosterSpec,
  before: Snapshot,
): Promise<string[]> {
  const after = await snapshot(git, "");
  const changed = changedPaths(before, after);

  const touched: string[] = [];
  const forbidden: string[] = [];
  for (const path of changed) {
    if (permitted(path, role.writes, roster.protectedFiles, [`${roster.dataDir}/`])) {
      touched.push(path);
    } else {
      forbidden.push(path);
    }
  }

  const outcomes: Record<string, string> = {};
  for (const path of forbidden) {
    const wasUntracked = after[path] === "untracked" && before[path] === undefined;
    try {
      if (wasUntracked) {
        await rm(path, { force: true });
        outcomes[path] = "deleted (was untracked)";
      } else {
        const result = await git.run(["checkout", "--", path]);
        outcomes[path] = result.code === 0 ? "reverted" : `revert failed: ${result.stderr.trim()}`;
      }
    } catch (error) {
      outcomes[path] = `rollback error: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  if (forbidden.length > 0) {
    throw new PermissionBreach(
      `role "${role.role}" wrote outside its permitted paths: ${forbidden.join(", ")}`,
      outcomes,
    );
  }

  return touched;
}
