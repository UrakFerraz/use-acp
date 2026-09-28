import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { asEnvelope, capture, resolveBase } from "./changes.ts";
import { NodeGit } from "./git.ts";

let dir: string;
let sessionDir: string;
let git: NodeGit;

async function commitFile(name: string, content: string, message: string): Promise<void> {
  writeFileSync(join(dir, name), content);
  await git.run(["add", "--", name]);
  await git.run(["commit", "-q", "-m", message]);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-changes-"));
  sessionDir = mkdtempSync(join(tmpdir(), "factory-changes-session-"));
  git = new NodeGit(dir);
  await git.run(["init", "-q", "-b", "main"]);
  await git.run(["config", "user.email", "test@example.com"]);
  await git.run(["config", "user.name", "Test"]);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(sessionDir, { recursive: true, force: true });
});

describe("resolveBase", () => {
  it("reports a dirty working tree when there are uncommitted changes, comparing against main", async () => {
    await commitFile("a.txt", "1", "first");
    writeFileSync(join(dir, "a.txt"), "2");
    const base = await resolveBase(git, {});
    expect(base.ref).toBe("main");
    expect(base.reason).toBe("dirty working tree");
  });

  it("falls back to HEAD~1 on a clean tree with no base branch resolvable at all", async () => {
    // Detach HEAD so "main" (the only branch) can't be found as a ref to merge-base against
    // from a *different* branch, forcing the true no-base-branch fallback path.
    await commitFile("a.txt", "1", "first");
    await commitFile("b.txt", "2", "second");
    const head = await git.run(["rev-parse", "HEAD"]).then((r) => r.stdout.trim());
    await git.run(["checkout", "-q", "--detach", head]);
    await git.run(["branch", "-D", "main"]);
    const base = await resolveBase(git, {});
    expect(base.ref).toBe("HEAD~1");
    expect(base.reason).toContain("clean tree");
  });

  it("dirties without any base branch falls back to diffing HEAD itself", async () => {
    await commitFile("a.txt", "1", "first");
    const head = await git.run(["rev-parse", "HEAD"]).then((r) => r.stdout.trim());
    await git.run(["checkout", "-q", "--detach", head]);
    await git.run(["branch", "-D", "main"]);
    writeFileSync(join(dir, "a.txt"), "2");
    const base = await resolveBase(git, {});
    expect(base.ref).toBe("HEAD");
    expect(base.reason).toBe("dirty working tree");
  });

  it("diffs the whole branch when it is ahead of the configured base", async () => {
    await commitFile("a.txt", "1", "base commit");
    const baseCommit = await git.run(["rev-parse", "HEAD"]).then((r) => r.stdout.trim());
    await git.run(["branch", "feature"]);
    await git.run(["checkout", "-q", "feature"]);
    await commitFile("b.txt", "2", "feature work");

    const base = await resolveBase(git, { base: "main" });
    expect(base.ref).toBe("main");
    expect(base.commit).toBe(baseCommit);
    expect(base.reason).toBe("branch ahead of base");
  });

  it("falls back from main to master when main doesn't exist", async () => {
    await git.run(["branch", "-m", "main", "master"]);
    await commitFile("a.txt", "1", "first");
    await commitFile("b.txt", "2", "second");
    const base = await resolveBase(git, {});
    // main doesn't exist, so master is picked; HEAD is master itself here, so it's a clean
    // comparison against master's own current commit (merge-base(HEAD, master) === HEAD).
    expect(base.ref).toBe("master");
    expect(base.reason).toBe("clean tree, comparing to previous commit");
  });
});

describe("capture", () => {
  it("writes the diff to context_handoff/changes.diff and reports files/counts", async () => {
    await commitFile("a.txt", "line1\n", "first");
    writeFileSync(join(dir, "a.txt"), "line1\nline2\n");
    writeFileSync(join(dir, "new.txt"), "brand new");

    const changeset = await capture(git, sessionDir, {});
    expect(changeset.files).toEqual(["a.txt"]);
    expect(changeset.untracked).toEqual(["new.txt"]);
    expect(changeset.insertions).toBe(1);
    expect(existsSync(changeset.diff_path)).toBe(true);
    expect(readFileSync(changeset.diff_path, "utf8")).toContain("+line2");
    expect(changeset.diff_path).toBe(join(sessionDir, "context_handoff", "changes.diff"));
  });

  it("truncates the diff and marks it truncated when it exceeds max_diff_lines", async () => {
    await commitFile("a.txt", "line\n", "first");
    const many = Array.from({ length: 50 }, (_, i) => `line${i}`).join("\n");
    writeFileSync(join(dir, "a.txt"), many);

    const changeset = await capture(git, sessionDir, { max_diff_lines: 5 });
    expect(changeset.truncated).toBe(true);
    expect(readFileSync(changeset.diff_path, "utf8").split("\n").length).toBeLessThanOrEqual(5);
  });

  it("does not truncate a small diff", async () => {
    await commitFile("a.txt", "line1\n", "first");
    writeFileSync(join(dir, "a.txt"), "line1\nline2\n");
    const changeset = await capture(git, sessionDir, {});
    expect(changeset.truncated).toBe(false);
  });
});

describe("asEnvelope", () => {
  it("shapes a ChangeSet as a success envelope with the diff as its artifact", async () => {
    await commitFile("a.txt", "line1\n", "first");
    writeFileSync(join(dir, "a.txt"), "line1\nline2\n");
    const changeset = await capture(git, sessionDir, {});

    const envelope = asEnvelope(changeset, "ready for review");
    expect(envelope.status).toBe("success");
    expect(envelope.changed_files).toEqual(["a.txt"]);
    expect(envelope.artifacts).toEqual([changeset.diff_path]);
    expect(envelope.notes_for_next_agent).toBe("ready for review");
    expect(envelope.summary).toContain("1 file(s) changed");
  });
});
