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

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "factory-perm-"));
});

afterEach(() => {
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

function ctx(git: NodeGit) {
  return {
    git,
    workspace: dir,
    protectedFiles: ["demo/software-factory-acp/", ".env"],
    alwaysWritable: [".factory/"],
  };
}

const agent = (writes: string[] | null) => ({ name: "builder", writes });

describe("snapshot", () => {
  it("captures tracked edits and untracked files separately", async () => {
    const git = await initRepo();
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
  it("returns the touched paths when everything the agent wrote was permitted", async () => {
    const git = await initRepo();
    const before = await snapshot(git, dir);
    writeFileSync(join(dir, "tracked.ts"), "export const a = 2;\n");
    expect(await enforce(ctx(git), agent(null), before)).toEqual(["tracked.ts"]);
  });

  it("rolls back a tracked edit outside a restricted agent's writes, then throws", async () => {
    const git = await initRepo();
    const before = await snapshot(git, dir);
    writeFileSync(join(dir, "tracked.ts"), "export const a = 2;\n");

    await expect(enforce(ctx(git), agent(["specs/"]), before)).rejects.toThrow(
      /builder is limited to \["specs\/"\] but modified 1 path\(s\):\n {2}- tracked\.ts -- rolled back/,
    );
    expect(readFileSync(join(dir, "tracked.ts"), "utf8")).toBe("export const a = 1;\n");
  });

  it("deletes a forbidden untracked file relative to the workspace, not the process cwd", async () => {
    const git = await initRepo();
    const before = await snapshot(git, dir);
    writeFileSync(join(dir, "sneaky.ts"), "export const c = 1;\n");

    const error = await enforce(ctx(git), agent([]), before).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PermissionBreach);
    expect((error as PermissionBreach).outcomes).toEqual({ "sneaky.ts": "deleted" });
    expect((error as Error).message).toMatch(/builder is read-only/);
    expect(existsSync(join(dir, "sneaky.ts"))).toBe(false);
  });

  it("never discards the operator's uncommitted work on a path that was already dirty", async () => {
    const git = await initRepo();
    writeFileSync(join(dir, "tracked.ts"), "export const a = 'operator';\n");
    const before = await snapshot(git, dir);
    // numstat fingerprints (upstream's): the agent's edit must change the line counts to show
    writeFileSync(join(dir, "tracked.ts"), "export const a = 'operator';\nexport const b = 2;\n");

    const error = await enforce(ctx(git), agent([]), before).catch((e: unknown) => e);
    expect((error as PermissionBreach).outcomes).toEqual({
      "tracked.ts": "left as-is (was already modified)",
    });
    expect(readFileSync(join(dir, "tracked.ts"), "utf8")).toContain("export const b = 2;");
  });

  it("names an agent that reverted the operator's uncommitted work", async () => {
    const git = await initRepo();
    writeFileSync(join(dir, "tracked.ts"), "export const a = 'operator';\n");
    const before = await snapshot(git, dir);
    await git.run(["checkout", "--", "tracked.ts"]);

    const error = await enforce(ctx(git), agent([]), before).catch((e: unknown) => e);
    expect((error as PermissionBreach).outcomes["tracked.ts"]).toMatch(/^REVERTED-BY-AGENT/);
  });

  it("keeps an agent's own report under the session runtime as touched", async () => {
    const git = await initRepo();
    mkdirSync(join(dir, "specs"), { recursive: true });
    mkdirSync(join(dir, ".factory"), { recursive: true });
    const before = await snapshot(git, dir);

    writeFileSync(join(dir, "specs", "plan.md"), "the plan");
    writeFileSync(join(dir, ".factory", "state.json"), "{}");

    expect(await enforce(ctx(git), agent(["specs/"]), before)).toEqual([
      ".factory/state.json",
      "specs/plan.md",
    ]);
  });

  it("the protected files stay protected from an unrestricted agent", async () => {
    const git = await initRepo();
    const before = await snapshot(git, dir);
    writeFileSync(join(dir, ".env"), "SECRET=1");
    await expect(enforce(ctx(git), agent(null), before)).rejects.toThrow(/barred from/);
  });
});
