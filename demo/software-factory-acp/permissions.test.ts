import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NodeGit } from "./git.ts";
import {
  changedPaths,
  enforce,
  globToRegExp,
  matches,
  PermissionBreach,
  permitted,
  snapshot,
} from "./permissions.ts";
import type { RoleSpec, RosterSpec } from "./roster.ts";

describe("globToRegExp / matches", () => {
  it("matches a literal path", () => {
    expect(matches("specs/plan.md", "specs/plan.md")).toBe(true);
    expect(matches("specs/other.md", "specs/plan.md")).toBe(false);
  });

  it("* matches within one path segment", () => {
    expect(matches("app_docs/x.md", "app_docs/*.md")).toBe(true);
    expect(matches("app_docs/nested/x.md", "app_docs/*.md")).toBe(false);
  });

  it("** crosses segments", () => {
    expect(matches("app_docs/nested/deep/x.md", "**/*.md")).toBe(true);
    expect(matches("x.md", "**/*.md")).toBe(true);
  });

  it("? matches exactly one non-slash character", () => {
    expect(globToRegExp("a?.txt").test("ab.txt")).toBe(true);
    expect(globToRegExp("a?.txt").test("a/.txt")).toBe(false);
    expect(globToRegExp("a?.txt").test("abc.txt")).toBe(false);
  });

  it("a trailing-slash pattern matches the directory and anything under it", () => {
    expect(matches("specs/", "specs/")).toBe(true);
    expect(matches("specs/plan.md", "specs/")).toBe(true);
    expect(matches("specs-other/plan.md", "specs/")).toBe(false);
  });

  it("escapes regex-special characters in a literal pattern", () => {
    expect(matches(".env", ".env")).toBe(true);
    expect(matches("Xenv", ".env")).toBe(false);
  });
});

describe("permitted", () => {
  const protectedFiles = ["demo/software-factory-acp/", ".env"];
  const alwaysWritable = [".factory/"];

  it("alwaysWritable wins over everything else", () => {
    expect(permitted(".factory/state.json", [], protectedFiles, alwaysWritable)).toBe(true);
    expect(permitted(".factory/state.json", null, [".factory/"], alwaysWritable)).toBe(true);
  });

  it("writes unlocks a path even if it's also in protectedFiles", () => {
    expect(permitted(".env", [".env"], protectedFiles, alwaysWritable)).toBe(true);
  });

  it("protectedFiles blocks a path not named in writes", () => {
    expect(permitted(".env", ["specs/"], protectedFiles, alwaysWritable)).toBe(false);
    expect(
      permitted("demo/software-factory-acp/roster.ts", [], protectedFiles, alwaysWritable),
    ).toBe(false);
  });

  it("writes === null means unrestricted", () => {
    expect(permitted("anything.ts", null, [], alwaysWritable)).toBe(true);
  });

  it("writes === [] means read-only", () => {
    expect(permitted("anything.ts", [], [], alwaysWritable)).toBe(false);
  });

  it("a non-matching writes list blocks the path", () => {
    expect(permitted("src/other.ts", ["specs/"], [], alwaysWritable)).toBe(false);
  });
});

describe("changedPaths", () => {
  it("finds keys whose value differs", () => {
    expect(changedPaths({ a: "1,0" }, { a: "1,1" })).toEqual(["a"]);
  });

  it("includes a key only present on one side", () => {
    expect(changedPaths({}, { a: "untracked" }).sort()).toEqual(["a"]);
    expect(changedPaths({ a: "1,0" }, {}).sort()).toEqual(["a"]);
  });

  it("finds nothing when both snapshots agree", () => {
    expect(changedPaths({ a: "1,0" }, { a: "1,0" })).toEqual([]);
  });
});

// permissions.enforce shells out to `git checkout` with relative paths, so these tests run with
// the process cwd pointed at the temp repo for the duration of each one.
let dir: string;
let originalCwd: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "factory-perm-"));
  originalCwd = process.cwd();
});

afterEach(() => {
  process.chdir(originalCwd);
  rmSync(dir, { recursive: true, force: true });
});

async function initRepo(): Promise<NodeGit> {
  const git = new NodeGit(dir);
  await git.run(["init", "-q", "-b", "main"]);
  await git.run(["config", "user.email", "test@example.com"]);
  await git.run(["config", "user.name", "Test"]);
  writeFileSync(join(dir, "tracked.ts"), "export const a = 1;\n");
  await git.run(["add", "--", "tracked.ts"]);
  await git.run(["commit", "-q", "-m", "base"]);
  return git;
}

function role(overrides: Partial<RoleSpec> = {}): RoleSpec {
  return {
    role: "builder",
    agentId: "claude",
    wsUrl: "ws://localhost:3003/message",
    color: "#000",
    purpose: "test",
    writes: null,
    prompts: { system: "/dev/null", user: "/dev/null" },
    ...overrides,
  };
}

function roster(overrides: Partial<RosterSpec> = {}): RosterSpec {
  return {
    id: "test",
    name: "Test",
    description: "",
    roles: {
      planner: role(),
      builder: role(),
      scout: role(),
      reviewer: role(),
      documenter: role(),
    },
    protectedFiles: ["demo/software-factory-acp/", ".env"],
    dataDir: ".factory",
    ...overrides,
  };
}

describe("snapshot", () => {
  it("captures tracked edits and untracked files separately", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const before = await snapshot(git, dir);
    expect(before).toEqual({});

    writeFileSync(join(dir, "tracked.ts"), "export const a = 2;\n");
    writeFileSync(join(dir, "new.ts"), "export const b = 1;\n");
    const after = await snapshot(git, dir);

    expect(after["tracked.ts"]).toMatch(/^\d+,\d+$/);
    expect(after["new.ts"]).toBe("untracked");
  });
});

describe("enforce", () => {
  it("returns the touched paths when everything the role wrote was permitted", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const before = await snapshot(git, dir);

    writeFileSync(join(dir, "tracked.ts"), "export const a = 2;\n");

    const touched = await enforce(git, role({ writes: null }), roster(), before);
    expect(touched).toEqual(["tracked.ts"]);
  });

  it("rolls back a tracked edit outside a restricted role's writes, then throws", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const before = await snapshot(git, dir);

    writeFileSync(join(dir, "tracked.ts"), "export const a = 2;\n");

    await expect(
      enforce(git, role({ writes: ["specs/"] }), roster(), before),
    ).rejects.toBeInstanceOf(PermissionBreach);

    expect(readFileSync(join(dir, "tracked.ts"), "utf8")).toBe("export const a = 1;\n");
  });

  it("deletes a forbidden untracked file, then throws", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const before = await snapshot(git, dir);

    writeFileSync(join(dir, "sneaky.ts"), "export const c = 1;\n");

    await expect(enforce(git, role({ writes: [] }), roster(), before)).rejects.toBeInstanceOf(
      PermissionBreach,
    );
    expect(existsSync(join(dir, "sneaky.ts"))).toBe(false);
  });

  it("reports the outcome for each rolled-back path on the thrown error", async () => {
    const git = await initRepo();
    process.chdir(dir);
    const before = await snapshot(git, dir);
    writeFileSync(join(dir, "tracked.ts"), "export const a = 2;\n");

    try {
      await enforce(git, role({ writes: [] }), roster(), before);
      expect.unreachable("enforce should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(PermissionBreach);
      const breach = error as PermissionBreach;
      expect(breach.outcomes["tracked.ts"]).toBe("reverted");
    }
  });

  it("a role writing only to its allowed paths alongside .factory/ keeps both as touched", async () => {
    const git = await initRepo();
    process.chdir(dir);
    mkdirSync(join(dir, "specs"), { recursive: true });
    mkdirSync(join(dir, ".factory"), { recursive: true });
    const before = await snapshot(git, dir);

    writeFileSync(join(dir, "specs", "plan.md"), "the plan");
    writeFileSync(join(dir, ".factory", "state.json"), "{}");

    const touched = await enforce(git, role({ writes: ["specs/"] }), roster(), before);
    expect(touched.sort()).toEqual([".factory/state.json", "specs/plan.md"].sort());
  });
});
