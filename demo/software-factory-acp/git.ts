import { execFile } from "node:child_process";
import { BlockedError } from "./errors.ts";

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface Git {
  cwd: string;
  run(args: string[], opts?: { signal?: AbortSignal }): Promise<GitResult>;
}

/**
 * Runs git via execFile (never a shell — args are passed as an array, so nothing an agent wrote
 * into a filename or commit message can be interpreted as shell syntax). Non-zero exits resolve
 * normally instead of throwing: git reports plenty of ordinary conditions that way (no commits
 * yet, nothing to commit, ref doesn't exist), and callers need that distinction, not a catch.
 */
export class NodeGit implements Git {
  readonly cwd: string;

  constructor(cwd: string) {
    this.cwd = cwd;
  }

  run(args: string[], opts: { signal?: AbortSignal } = {}): Promise<GitResult> {
    return new Promise((resolve) => {
      execFile(
        "git",
        args,
        { cwd: this.cwd, maxBuffer: 32 * 1024 * 1024, signal: opts.signal },
        (error, stdout, stderr) => {
          const code = error && typeof error.code === "number" ? error.code : error ? 1 : 0;
          resolve({ code, stdout, stderr });
        },
      );
    });
  }
}

export async function isRepo(git: Git): Promise<boolean> {
  const result = await git.run(["rev-parse", "--is-inside-work-tree"]);
  return result.code === 0 && result.stdout.trim() === "true";
}

export async function rev(git: Git, ref: string): Promise<string | undefined> {
  const result = await git.run(["rev-parse", ref]);
  return result.code === 0 ? result.stdout.trim() : undefined;
}

export async function shortSha(git: Git, ref: string): Promise<string | undefined> {
  const result = await git.run(["rev-parse", "--short", ref]);
  return result.code === 0 ? result.stdout.trim() : undefined;
}

export async function refExists(git: Git, ref: string): Promise<boolean> {
  const result = await git.run(["rev-parse", "--verify", "--quiet", ref]);
  return result.code === 0;
}

export async function mergeBase(git: Git, a: string, b: string): Promise<string | undefined> {
  const result = await git.run(["merge-base", a, b]);
  return result.code === 0 ? result.stdout.trim() : undefined;
}

export async function isDirty(git: Git): Promise<boolean> {
  const result = await git.run(["status", "--porcelain"]);
  return result.stdout.trim().length > 0;
}

export async function untrackedFiles(git: Git): Promise<string[]> {
  const result = await git.run(["ls-files", "--others", "--exclude-standard"]);
  return result.stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

export async function diffFiles(git: Git, base: string): Promise<string[]> {
  const result = await git.run(["diff", "--name-only", base]);
  return result.stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

export async function diffStat(git: Git, base: string): Promise<string> {
  const result = await git.run(["diff", "--stat", base]);
  return result.stdout;
}

export async function diffCounts(
  git: Git,
  base: string,
): Promise<{ insertions: number; deletions: number }> {
  const result = await git.run(["diff", "--numstat", base]);
  let insertions = 0;
  let deletions = 0;
  for (const line of result.stdout.split("\n")) {
    if (!line.trim()) continue;
    const [ins, del] = line.split("\t");
    // Binary files report "-" for both counts; they add no line counts, but they did change.
    insertions += Number.parseInt(ins ?? "", 10) || 0;
    deletions += Number.parseInt(del ?? "", 10) || 0;
  }
  return { insertions, deletions };
}

export async function diffText(git: Git, base: string): Promise<string> {
  const result = await git.run(["diff", base]);
  return result.stdout;
}

/**
 * Stages and commits ONLY the given paths — never `git add -A` — because a run must never
 * sweep up unrelated changes another process left in the same working tree.
 */
export async function commitPaths(git: Git, message: string, paths: string[]): Promise<string> {
  if (!(await isRepo(git))) {
    throw new BlockedError("not a git repository -- run `git init` and commit once, then retry");
  }
  if (paths.length === 0) {
    throw new Error("nothing to commit -- the preceding phases changed no files");
  }
  const add = await git.run(["add", "--", ...paths]);
  if (add.code !== 0) {
    throw new Error(`git add failed: ${add.stderr.trim() || add.stdout.trim()}`);
  }
  const commit = await git.run(["commit", "-m", message, "--", ...paths]);
  if (commit.code !== 0) {
    throw new Error(`git commit failed: ${commit.stderr.trim() || commit.stdout.trim()}`);
  }
  const sha = await shortSha(git, "HEAD");
  if (!sha) throw new Error("git commit succeeded but HEAD could not be resolved");
  return sha;
}

/** The URL a remote fetches from, or undefined when there is no such remote. */
export async function remoteUrl(git: Git, remote: string): Promise<string | undefined> {
  const result = await git.run(["remote", "get-url", remote]);
  return result.code === 0 ? result.stdout.trim() : undefined;
}

/** The sha a branch has on the remote, "" when the remote has no such branch. */
export async function remoteBranchSha(git: Git, remote: string, branch: string): Promise<string> {
  const result = await git.run(["ls-remote", "--heads", remote, `refs/heads/${branch}`]);
  if (result.code !== 0) {
    throw new Error(
      `git ls-remote ${remote} failed: ${result.stderr.trim() || result.stdout.trim()}`,
    );
  }
  return result.stdout.trim().split(/\s+/)[0] ?? "";
}

export interface PushParams {
  remote: string;
  /** What to push: a ref or a sha */
  source: string;
  /** The remote branch to update, without refs/heads/ */
  branch: string;
  /** Branch names this caller may push to; anything else is refused before git runs */
  allowed: RegExp;
  /**
   * The sha the remote branch must have now for the push to go ahead ("" = must not exist): the
   * push may then move the branch anywhere (a rebased branch, a release undone). Left out, only a
   * fast-forward is accepted.
   */
  expect?: string;
}

/**
 * Pushes one ref to one remote branch, and nothing else: never a force without the sha the
 * branch is expected to hold (--force-with-lease), never a branch outside `allowed`.
 */
export async function pushBranch(git: Git, params: PushParams): Promise<void> {
  const { remote, source, branch, allowed, expect } = params;
  if (!allowed.test(branch)) {
    throw new BlockedError(`refusing to push to ${branch}: only ${allowed} may be pushed`);
  }
  const args = ["push", "--porcelain"];
  if (expect !== undefined) args.push(`--force-with-lease=refs/heads/${branch}:${expect}`);
  args.push(remote, `${source}:refs/heads/${branch}`);
  const result = await git.run(args);
  if (result.code !== 0) {
    throw new Error(
      `git push ${remote} ${branch} failed: ${[result.stdout.trim(), result.stderr.trim()].filter(Boolean).join(" | ").slice(-800)}`,
    );
  }
}
