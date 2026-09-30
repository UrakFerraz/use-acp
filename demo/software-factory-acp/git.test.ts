import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  commitPaths,
  diffCounts,
  diffFiles,
  diffStat,
  diffText,
  isDirty,
  isRepo,
  mergeBase,
  NodeGit,
  refExists,
  rev,
  shortSha,
  untrackedFiles,
} from "./git.ts";

let dir: string;
let git: NodeGit;

async function init(): Promise<void> {
  git = new NodeGit(dir);
  // Pin the initial branch name: git's default varies by global config, and mergeBase below
  // needs a known "main" to compare against.
  await git.run(["init", "-q", "-b", "main"]);
  await git.run(["config", "user.email", "test@example.com"]);
  await git.run(["config", "user.name", "Test"]);
}

async function commitFile(name: string, content: string, message: string): Promise<void> {
  writeFileSync(join(dir, name), content);
  await git.run(["add", "--", name]);
  await git.run(["commit", "-q", "-m", message]);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-git-"));
  await init();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("NodeGit.run", () => {
  it("resolves rather than throws on a non-zero exit", async () => {
    const result = await git.run(["rev-parse", "not-a-ref"]);
    expect(result.code).not.toBe(0);
    expect(result.stderr.length).toBeGreaterThan(0);
  });

  it("captures stdout on success", async () => {
    await commitFile("a.txt", "hello", "first");
    const result = await git.run(["log", "--oneline"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("first");
  });
});

describe("isRepo", () => {
  it("is true inside a git working tree", async () => {
    expect(await isRepo(git)).toBe(true);
  });

  it("is false outside one", async () => {
    const outside = mkdtempSync(join(tmpdir(), "factory-notgit-"));
    try {
      expect(await isRepo(new NodeGit(outside))).toBe(false);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("rev/shortSha/refExists", () => {
  it("resolves HEAD once there is a commit", async () => {
    await commitFile("a.txt", "hello", "first");
    const full = await rev(git, "HEAD");
    const short = await shortSha(git, "HEAD");
    expect(full).toHaveLength(40);
    expect(short && full?.startsWith(short)).toBe(true);
    expect(await refExists(git, "HEAD")).toBe(true);
  });

  it("returns undefined/false with no commits yet", async () => {
    expect(await rev(git, "HEAD")).toBeUndefined();
    expect(await refExists(git, "HEAD")).toBe(false);
  });
});

describe("mergeBase", () => {
  it("finds the common ancestor of two branches", async () => {
    await commitFile("a.txt", "1", "base");
    const base = await rev(git, "HEAD");
    await git.run(["checkout", "-q", "-b", "feature"]);
    await commitFile("b.txt", "2", "feature work");
    expect(await mergeBase(git, "feature", "main")).toBe(base);
  });
});

describe("isDirty/untrackedFiles", () => {
  it("is clean right after a commit", async () => {
    await commitFile("a.txt", "1", "base");
    expect(await isDirty(git)).toBe(false);
    expect(await untrackedFiles(git)).toEqual([]);
  });

  it("is dirty with an uncommitted edit, and lists an untracked file separately", async () => {
    await commitFile("a.txt", "1", "base");
    writeFileSync(join(dir, "a.txt"), "2");
    writeFileSync(join(dir, "new.txt"), "new");
    expect(await isDirty(git)).toBe(true);
    expect(await untrackedFiles(git)).toEqual(["new.txt"]);
  });
});

describe("diff helpers", () => {
  it("reports files, stat, counts and text against a base", async () => {
    await commitFile("a.txt", "line1\n", "base");
    const base = (await rev(git, "HEAD")) ?? "";
    writeFileSync(join(dir, "a.txt"), "line1\nline2\n");
    await git.run(["add", "--", "a.txt"]);
    await git.run(["commit", "-q", "-m", "second"]);

    expect(await diffFiles(git, base)).toEqual(["a.txt"]);
    expect(await diffStat(git, base)).toContain("a.txt");
    expect(await diffCounts(git, base)).toEqual({ insertions: 1, deletions: 0 });
    expect(await diffText(git, base)).toContain("+line2");
  });
});

describe("commitPaths", () => {
  it("throws for an empty path list", async () => {
    await expect(commitPaths(git, "msg", [])).rejects.toThrow("nothing to commit");
  });

  it("stages and commits only the given paths, not other pending changes", async () => {
    await commitFile("a.txt", "1", "base");
    writeFileSync(join(dir, "a.txt"), "2");
    writeFileSync(join(dir, "unrelated.txt"), "should not be committed");

    const sha = await commitPaths(git, "update a", ["a.txt"]);
    expect(sha).toMatch(/^[0-9a-f]+$/);

    const status = await git.run(["status", "--porcelain"]);
    // unrelated.txt must still show up as untracked; a.txt must not
    expect(status.stdout).toContain("unrelated.txt");
    expect(status.stdout).not.toContain("a.txt");
  });

  it("throws a clear error when there is nothing to commit for those paths", async () => {
    await commitFile("a.txt", "1", "base");
    await expect(commitPaths(git, "no-op", ["a.txt"])).rejects.toThrow(/git commit failed/);
  });
});
