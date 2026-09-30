import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ensureFactoryGitignore,
  factoryGitignorePath,
  WorkspaceLock,
  WorkspaceLockedError,
  workspaceLockPath,
} from "./workspace-lock.ts";

let workspace: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "factory-lock-"));
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

describe("WorkspaceLock", () => {
  it("acquires the lock, writing pid/adwId/startedAt", () => {
    const path = workspaceLockPath(workspace);
    const lock = new WorkspaceLock(path, 12345);
    lock.acquire("adw1");
    const info = JSON.parse(readFileSync(path, "utf8"));
    expect(info).toMatchObject({ pid: 12345, adwId: "adw1" });
    expect(typeof info.startedAt).toBe("string");
  });

  it("throws when a live process already holds the lock", () => {
    const path = workspaceLockPath(workspace);
    new WorkspaceLock(path, process.pid).acquire("adw1"); // this test process is definitely alive
    expect(() => new WorkspaceLock(path, process.pid + 1).acquire("adw2")).toThrow(
      WorkspaceLockedError,
    );
  });

  it("takes over a stale lock left by a dead pid", () => {
    const path = workspaceLockPath(workspace);
    // A pid this high is essentially guaranteed not to exist
    const deadPid = 999_999;
    new WorkspaceLock(path, deadPid).acquire("adw1");
    const takeover = new WorkspaceLock(path, process.pid);
    expect(() => takeover.acquire("adw2")).not.toThrow();
    const info = JSON.parse(readFileSync(path, "utf8"));
    expect(info).toMatchObject({ adwId: "adw2", pid: process.pid });
  });

  it("release() deletes the lock file when it still holds this run's pid", () => {
    const path = workspaceLockPath(workspace);
    const lock = new WorkspaceLock(path, process.pid);
    lock.acquire("adw1");
    lock.release();
    expect(existsSync(path)).toBe(false);
  });

  it("release() does nothing if the lock was taken over by someone else", () => {
    const path = workspaceLockPath(workspace);
    const mine = new WorkspaceLock(path, process.pid);
    mine.acquire("adw1");
    // Someone else takes over (simulating a stale-lock takeover elsewhere)
    writeFileSync(path, JSON.stringify({ pid: process.pid + 1, adwId: "adw2", startedAt: "now" }));
    mine.release();
    expect(existsSync(path)).toBe(true);
  });

  it("release() before acquire() is a no-op", () => {
    const lock = new WorkspaceLock(workspaceLockPath(workspace));
    expect(() => lock.release()).not.toThrow();
  });
});

describe("ensureFactoryGitignore", () => {
  it("creates .factory/.gitignore ignoring the runtime but not a workspace config", () => {
    ensureFactoryGitignore(workspace);
    expect(readFileSync(factoryGitignorePath(workspace), "utf8")).toBe(
      "*\n!.gitignore\n!sssf.config.yaml\n",
    );
  });

  it("leaves an existing .gitignore alone", () => {
    const path = factoryGitignorePath(workspace);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "custom\n");
    ensureFactoryGitignore(workspace);
    expect(readFileSync(path, "utf8")).toBe("custom\n");
  });
});
