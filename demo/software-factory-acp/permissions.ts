import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { AgentConfig } from "./config.ts";

/*
 * What an agent may CHANGE, enforced in code after the fact (upstream's permissions.py).
 *
 * `tools:` is a capability list, not a sandbox: `bash` runs anything (`git checkout` included)
 * and `write` reaches any path. So permission is verified the way every other claim is -- after
 * the fact, against the repo itself. `snapshot()` fingerprints the working tree's change-set
 * before an agent runs; `enforce()` compares it afterwards. Comparing change-sets rather than
 * watching writes is what catches a `git checkout`: a path that was dirty before and is clean
 * after has been reverted, and a reversion is a modification.
 *
 * A breach is NOT a gate violation. Gates are for work an agent can be asked to redo; a breach
 * cannot be corrected by re-prompting, because the write already happened. It aborts the phase.
 */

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
  return [...paths].filter((path) => before[path] !== after[path]).sort();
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

export interface EnforceContext {
  git: GitLike;
  /** The repo root: git's cwd, and what an untracked path is deleted relative to */
  workspace: string;
  /** Off-limits to any agent that does not name them in its own `writes` */
  protectedFiles: string[];
  /** The session runtime every agent may always write, e.g. `.factory/` */
  alwaysWritable: string[];
}

/**
 * Undoes one unauthorized change and says what happened. Only changes the agent INTRODUCED are
 * undone: a path that was already dirty when the agent started is left exactly as it is, since
 * the operator had uncommitted work there and discarding it to tidy up would be the same harm
 * this module exists to prevent.
 */
async function rollBack(
  ctx: EnforceContext,
  path: string,
  before: Snapshot,
  after: Snapshot,
): Promise<string> {
  if (path in before) {
    return path in after
      ? "left as-is (was already modified)"
      : "REVERTED-BY-AGENT (uncommitted work lost, cannot restore)";
  }
  if (after[path] === "untracked") {
    try {
      await rm(join(ctx.workspace, path), { force: true });
      return "deleted";
    } catch (error) {
      return `could not delete (${error instanceof Error ? error.message : String(error)})`;
    }
  }
  const result = await ctx.git.run(["checkout", "--", path]);
  return result.code === 0 ? "rolled back" : "could not roll back";
}

/**
 * Compares the tree against `before`; undoes and throws if the agent overstepped. Returns the
 * paths it legitimately changed, so the trace records what an agent actually touched rather than
 * only what its envelope claimed.
 */
export async function enforce(
  ctx: EnforceContext,
  agent: Pick<AgentConfig, "name" | "writes">,
  before: Snapshot,
): Promise<string[]> {
  const after = await snapshot(ctx.git, ctx.workspace);
  const touched = changedPaths(before, after);
  const breaches = touched.filter(
    (path) => !permitted(path, agent.writes, ctx.protectedFiles, ctx.alwaysWritable),
  );
  if (breaches.length === 0) return touched;

  const outcomes: Record<string, string> = {};
  for (const path of breaches) outcomes[path] = await rollBack(ctx, path, before, after);
  const scope =
    agent.writes && agent.writes.length === 0
      ? "read-only"
      : agent.writes
        ? `limited to ${JSON.stringify(agent.writes)}`
        : `barred from ${JSON.stringify(ctx.protectedFiles)}`;
  const detail = Object.entries(outcomes)
    .map(([path, outcome]) => `  - ${path} -- ${outcome}`)
    .join("\n");
  throw new PermissionBreach(
    `${agent.name} is ${scope} but modified ${breaches.length} path(s):\n${detail}`,
    outcomes,
  );
}
