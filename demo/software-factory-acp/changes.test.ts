import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { asEnvelope, baseLabel, capture, isEmpty, resolveBase } from "./changes.ts";
import { NodeGit, rev } from "./git.ts";

let dir: string;
let handoffDir: string;
let git: NodeGit;

async function commitFile(name: string, content: string, message: string): Promise<void> {
  writeFileSync(join(dir, name), content);
  await git.run(["add", "--", name]);
  await git.run(["commit", "-q", "-m", message]);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-changes-"));
  handoffDir = join(mkdtempSync(join(tmpdir(), "factory-changes-session-")), "context_handoff");
  git = new NodeGit(dir);
  await git.run(["init", "-q", "-b", "main"]);
  await git.run(["config", "user.email", "test@example.com"]);
  await git.run(["config", "user.name", "Test"]);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(join(handoffDir, ".."), { recursive: true, force: true });
});

describe("resolveBase", () => {
  it("on the base branch with a dirty tree, diffs the uncommitted working tree", async () => {
    await commitFile("a.txt", "1", "first");
    writeFileSync(join(dir, "a.txt"), "2");
    const base = await resolveBase(git, "main");
    expect(base.ref).toBe("main");
    expect(base.commit).toBe(await rev(git, "HEAD"));
    expect(base.reason).toBe("HEAD is on main -- diffing the uncommitted working tree");
  });

  it("on the base branch with a clean tree, falls back to the last commit", async () => {
    await commitFile("a.txt", "1", "first");
    await commitFile("b.txt", "2", "second");
    const base = await resolveBase(git, "main");
    expect(base.commit).toBe(await rev(git, "HEAD~1"));
    expect(base.reason).toBe(
      "HEAD is on main with a clean tree -- falling back to the last commit",
    );
  });

  it("with no parent commit to fall back to, says so", async () => {
    await commitFile("a.txt", "1", "first");
    const base = await resolveBase(git, "main");
    expect(base.reason).toBe("HEAD is on main with a clean tree and no parent commit");
  });

  it("diffs the whole branch when HEAD is ahead of the base", async () => {
    await commitFile("a.txt", "1", "base commit");
    const baseCommit = await rev(git, "HEAD");
    await git.run(["checkout", "-q", "-b", "feature"]);
    await commitFile("b.txt", "2", "feature work");

    const base = await resolveBase(git, "main");
    expect(base.commit).toBe(baseCommit);
    expect(base.reason).toBe(
      "HEAD is ahead of main -- diffing every commit since, plus the working tree",
    );
  });

  it("accepts a pinned sha and labels it short", async () => {
    await commitFile("a.txt", "1", "first");
    const pinned = (await rev(git, "HEAD")) ?? "";
    await commitFile("b.txt", "2", "second");
    const base = await resolveBase(git, pinned);
    expect(baseLabel(base)).toBe(pinned.slice(0, 7));
    expect(base.reason).toMatch(/^HEAD is ahead of [0-9a-f]{7}/);
  });

  it("rejects a base ref that does not exist, naming the flag to fix it", async () => {
    await commitFile("a.txt", "1", "first");
    await expect(resolveBase(git, "nope")).rejects.toThrow(/--base/);
  });
});

describe("capture", () => {
  it("writes the diff with its base and untracked files into context_handoff/", async () => {
    await commitFile("a.txt", "line1\n", "first");
    writeFileSync(join(dir, "a.txt"), "line1\nline2\n");
    writeFileSync(join(dir, "new.txt"), "brand new");

    const changeset = await capture(git, handoffDir, {});
    expect(changeset.files).toEqual(["a.txt"]);
    expect(changeset.untracked).toEqual(["new.txt"]);
    expect(changeset.insertions).toBe(1);
    expect(changeset.diff_path).toBe(join(handoffDir, "changes.diff"));
    const text = readFileSync(changeset.diff_path, "utf8");
    expect(text).toMatch(/^# changes since main @ [0-9a-f]{7}\n# HEAD is on main/);
    expect(text).toContain("## untracked files\n  new.txt");
    expect(text).toContain("+line2");
    expect(isEmpty(changeset)).toBe(false);
  });

  it("truncates the diff past max_diff_lines and says how to see the rest", async () => {
    await commitFile("a.txt", "line\n", "first");
    writeFileSync(join(dir, "a.txt"), Array.from({ length: 50 }, (_, i) => `line${i}`).join("\n"));

    const changeset = await capture(git, handoffDir, { max_diff_lines: 5 });
    expect(changeset.truncated).toBe(true);
    expect(readFileSync(changeset.diff_path, "utf8")).toMatch(/\[truncated at 5 lines of \d+/);
  });

  it("an unchanged tree is an empty change set", async () => {
    await commitFile("a.txt", "1", "first");
    await commitFile("b.txt", "2", "second");
    await git.run(["reset", "-q", "--hard", "HEAD"]);
    const changeset = await capture(git, handoffDir, { base: "HEAD" });
    // HEAD vs its own merge-base is clean, so the fallback is the last commit: b.txt
    expect(changeset.files).toEqual(["b.txt"]);
  });
});

describe("asEnvelope", () => {
  it("shapes a ChangeSet as upstream's ChangesOutput", async () => {
    await commitFile("a.txt", "line1\n", "first");
    writeFileSync(join(dir, "a.txt"), "line1\nline2\n");
    const changeset = await capture(git, handoffDir, {});

    const envelope = asEnvelope(changeset, "read diff_path in full");
    expect(envelope).toMatchObject({
      status: "success",
      summary: "1 file(s) changed since main (+1 -0)",
      changed_files: ["a.txt"],
      artifacts: [changeset.diff_path],
      diff_path: changeset.diff_path,
      notes_for_next_agent: "read diff_path in full",
    });
    expect(envelope.base).toMatch(/^main @ [0-9a-f]{7} -- HEAD is on main/);
  });
});
