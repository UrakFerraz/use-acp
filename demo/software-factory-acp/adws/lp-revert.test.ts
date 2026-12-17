import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../config.ts";
import type { Deployer, DeployerHistoryEntry, DeployerJob } from "../deployer-client.ts";
import { BlockedError } from "../errors.ts";
import { NodeGit } from "../git.ts";
import { makeRun } from "../test-support.ts";
import type { ReleaseEnv } from "./lp-release.ts";
import { lpRevert } from "./lp-revert.ts";
import type { AdwEnv } from "./types.ts";

const CONFIG = loadConfig("design-system");
let root: string;
let remote: string;
let dir: string;
let git: NodeGit;
/** production's commits: the tag that ran before the release, a commit pushed after it and never
 * deployed alone (the release's base), and the release */
let before: string;
let base: string;
let released: string;

async function sh(g: NodeGit, args: string[]) {
  const r = await g.run(args);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

async function commit(path: string, text: string, message: string) {
  writeFileSync(join(dir, path), text);
  await sh(git, ["add", "--", path]);
  await sh(git, ["commit", "-q", "-m", message]);
  return sh(git, ["rev-parse", "HEAD"]);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "factory-revert-"));
  remote = join(root, "UrakFerraz", "next-strapi-launchpad.git");
  mkdirSync(remote, { recursive: true });
  await sh(new NodeGit(remote), ["init", "-q", "--bare", "-b", "production"]);
  dir = join(root, "launchpad");
  mkdirSync(dir);
  git = new NodeGit(dir);
  await sh(git, ["init", "-q", "-b", "site/main"]);
  await sh(git, ["config", "user.email", "test@example.com"]);
  await sh(git, ["config", "user.name", "Test"]);
  writeFileSync(join(dir, ".gitignore"), ".factory/\n");
  before = await commit("README.md", "launchpad\n", "deployed");
  base = await commit("ci.yml", "on: push\n", "a workflow change, never deployed alone");
  released = await commit("page.tsx", "export default 1;\n", "the card's change");
  await sh(git, ["remote", "add", "origin", remote]);
  await sh(git, ["push", "-q", "origin", "HEAD:refs/heads/production"]);
  await sh(git, ["reset", "-q", "--hard", before]);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const remoteSha = (branch: string) =>
  sh(new NodeGit(remote), ["rev-parse", `refs/heads/${branch}`]).catch(() => "");

function fakeDeployer(
  opts: {
    running?: string;
    history?: DeployerHistoryEntry[];
    rollback?: DeployerJob["state"];
  } = {},
) {
  const calls: string[] = [];
  const deployer: Deployer = {
    url: "http://deployer.test",
    status: async () => {
      const tag = opts.running ?? released;
      return { running: { next: tag, strapi: tag }, envTag: tag };
    },
    history: async () =>
      opts.history ?? [
        { at: "1", action: "deploy", tag: before, from: "0".repeat(40), result: "ok" },
        { at: "2", action: "deploy", tag: released, from: before, result: "ok" },
      ],
    images: async () => ({ ready: true, next: true, strapi: true }),
    deploy: async () => {
      throw new Error("lp_revert never deploys");
    },
    rollback: async (tag) => {
      calls.push(`rollback ${tag.slice(0, 7)}`);
      return { id: "j1", action: "rollback", state: opts.rollback ?? "ok", log: ["rollback"] };
    },
  };
  return { deployer, calls };
}

function releaseEnv(deployer: Deployer | undefined): ReleaseEnv {
  return {
    deployer,
    remote: "origin",
    siteUrl: "https://lp.test",
    cmsUrl: "https://cms.test",
    probe: async (url) => ({
      status: url.endsWith("/mcp") ? 404 : 200,
      robots: "noindex, nofollow",
      body: url.endsWith("robots.txt") ? "User-agent: *\nDisallow: /\n" : "<html></html>",
    }),
    imageWaitMs: 60_000,
    imagePollMs: 1,
    smokeWaitMs: 0,
    env: {},
    sleep: async () => {},
    uploadMedia: async () => {
      throw new Error("no uploads here");
    },
    contentMcp: () => {
      throw new Error("no Strapi here");
    },
  };
}

async function revert(
  rel: ReleaseEnv,
  prompt = `Revert ${released} back to ${base}\n\nFix the hero`,
) {
  const { run, recorder } = makeRun({ dir, git, members: {}, adw: "lp_revert", config: CONFIG });
  const env: AdwEnv = {
    run,
    quality: {
      runTests: async () => undefined as never,
      runQuality: async () => undefined as never,
    },
    changes: { capture: async () => undefined as never },
    git: { rev: async () => "" },
    release: rel,
  };
  let error: unknown;
  let result: Awaited<ReturnType<typeof lpRevert>> | undefined;
  try {
    result = await lpRevert(env, { prompt });
  } catch (e) {
    error = e;
  }
  run.finish(result?.accepted ?? false, error instanceof Error ? error.message : "");
  return { names: recorder.phaseNames(), result, error };
}

describe("lp_revert", () => {
  it("starts the tag that ran before, moves production back to the release's base, and smoke tests", async () => {
    const { deployer, calls } = fakeDeployer();
    const { names, result, error } = await revert(releaseEnv(deployer));
    expect(error).toBeUndefined();
    expect(result?.accepted).toBe(true);
    expect(names).toEqual(["request", "preflight", "rollback", "reset", "smoke"]);
    expect(calls).toEqual([`rollback ${before.slice(0, 7)}`]);
    // the commit pushed before the release, never deployed alone, stays on production
    expect(await remoteSha("production")).toBe(base);
    expect(result?.outputs).toEqual({ reverted: { from: released, to: base } });
  });

  it("picks up where an earlier attempt stopped", async () => {
    const { deployer, calls } = fakeDeployer({ running: before });
    const { result, error } = await revert(releaseEnv(deployer));
    expect(error).toBeUndefined();
    expect(result?.accepted).toBe(true);
    expect(calls).toEqual([]);
    expect(await remoteSha("production")).toBe(base);

    const again = await revert(releaseEnv(fakeDeployer({ running: before }).deployer));
    expect(again.result?.accepted).toBe(true);
  });

  it("refuses a base the release was not made on", async () => {
    const { error } = await revert(
      releaseEnv(fakeDeployer().deployer),
      `Revert ${released} back to ${"9".repeat(40)}`,
    );
    expect(String(error)).toContain("is not where");
  });

  it("refuses when a later release runs on top, touching nothing", async () => {
    const { deployer, calls } = fakeDeployer({ running: "c".repeat(40) });
    const { error, names } = await revert(releaseEnv(deployer));
    expect(error).toBeInstanceOf(BlockedError);
    expect(String(error)).toContain("a later release is on top");
    expect(names).toEqual(["request", "preflight"]);
    expect(calls).toEqual([]);
    expect(await remoteSha("production")).toBe(released);
  });

  it("refuses without a deploy of that sha in the history, or when production's branch moved", async () => {
    const empty = await revert(releaseEnv(fakeDeployer({ history: [] }).deployer));
    expect(String(empty.error)).toContain("no successful deploy");

    await sh(git, ["push", "-q", "--force", "origin", `${before}:refs/heads/production`]);
    const moved = await revert(releaseEnv(fakeDeployer().deployer));
    expect(String(moved.error)).toContain("something was pushed after the release");
  });

  it("needs the sha and a deployer", async () => {
    expect((await revert(releaseEnv(fakeDeployer().deployer), "Revert it")).error).toBeInstanceOf(
      BlockedError,
    );
    expect(String((await revert(releaseEnv(undefined))).error)).toContain("no deployer");
  });

  it("leaves production's branch alone when the rollback fails", async () => {
    const { error } = await revert(releaseEnv(fakeDeployer({ rollback: "failed" }).deployer));
    expect(String(error)).toContain("ended failed");
    expect(await remoteSha("production")).toBe(released);
  });
});
