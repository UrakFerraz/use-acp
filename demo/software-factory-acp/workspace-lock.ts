import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface LockInfo {
  pid: number;
  adwId: string;
  startedAt: string;
}

export class WorkspaceLockedError extends Error {
  holder: LockInfo;
  constructor(holder: LockInfo) {
    super(
      `a run is already active in this workspace (adw ${holder.adwId}, pid ${holder.pid}, started ${holder.startedAt})`,
    );
    this.name = "WorkspaceLockedError";
    this.holder = holder;
  }
}

function isAlive(pid: number): boolean {
  try {
    // Signal 0 sends nothing; it only checks whether the process exists and is ours to signal.
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLock(path: string): LockInfo | undefined {
  try {
    const info = JSON.parse(readFileSync(path, "utf8")) as LockInfo;
    return typeof info?.pid === "number" ? info : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One run per workspace, enforced with `.factory/lock`. `wx` (write, fail if exists) makes the
 * creation itself atomic, so two processes racing to start a run can't both believe they got it.
 * A lock left behind by a process that has since died (crash, kill -9) is detected via
 * `process.kill(pid, 0)` and taken over rather than blocking forever.
 */
export class WorkspaceLock {
  readonly path: string;
  #pid: number;
  #held = false;

  constructor(path: string, pid: number = process.pid) {
    this.path = path;
    this.#pid = pid;
  }

  /** Acquires the lock, throwing WorkspaceLockedError if another live process holds it. */
  acquire(adwId: string): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const info: LockInfo = { pid: this.#pid, adwId, startedAt: new Date().toISOString() };
    try {
      writeFileSync(this.path, JSON.stringify(info), { flag: "wx" });
      this.#held = true;
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }

    const holder = readLock(this.path);
    if (!holder || !isAlive(holder.pid)) {
      // Stale (unreadable, or its pid is gone): take it over.
      writeFileSync(this.path, JSON.stringify(info));
      this.#held = true;
      return;
    }
    throw new WorkspaceLockedError(holder);
  }

  /** Deletes the lock file, but only if it still holds this run's own pid. */
  release(): void {
    if (!this.#held) return;
    this.#held = false;
    const holder = readLock(this.path);
    if (!holder || holder.pid !== this.#pid) return; // taken over by someone else; not ours to remove
    try {
      rmSync(this.path, { force: true });
    } catch {
      // Best-effort: a workspace with a stray lock still self-heals via the stale-pid check above.
    }
  }
}

/** Convenience for a caller that just wants the acquire/release pair around a run. */
export function acquireWorkspaceLock(path: string, adwId: string): WorkspaceLock {
  const lock = new WorkspaceLock(path);
  lock.acquire(adwId);
  return lock;
}

export function workspaceLockPath(workspace: string): string {
  return `${workspace}/.factory/lock`;
}

/** The run holding this workspace's lock, if its process is still alive. */
export function liveRunId(workspace: string): string | undefined {
  const holder = readLock(workspaceLockPath(workspace));
  return holder && isAlive(holder.pid) ? holder.adwId : undefined;
}

export function factoryGitignorePath(workspace: string): string {
  return `${workspace}/.factory/.gitignore`;
}

/**
 * Ensures `.factory/.gitignore` exists and ignores the runtime (sessions, lock, logs), so it never
 * enters a commit -- everything but a workspace's own sssf.config.yaml, which is worth versioning.
 */
export function ensureFactoryGitignore(workspace: string): void {
  const path = factoryGitignorePath(workspace);
  if (existsSync(path)) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "*\n!.gitignore\n!sssf.config.yaml\n");
}
