import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../config.ts";
import type { Deployer, DeployerJob } from "../deployer-client.ts";
import { PLAYWRIGHT_OUTPUT } from "../design-system-gates.ts";
import { BlockedError } from "../errors.ts";
import { NodeGit, pushBranch } from "../git.ts";
import { envelopeText, makeRun, scriptedMember } from "../test-support.ts";
import {
  landingSlugs,
  lpRelease,
  PUBLIC_SMOKE,
  publicProblem,
  type ReleaseEnv,
  releaseBranch,
} from "./lp-release.ts";
import type { AdwEnv } from "./types.ts";

const CONFIG = loadConfig("design-system");
const PREVIOUS = "f".repeat(40);
const BRANCH = "aos/card-1";

let root: string;
let remote: string;
let dir: string;
let git: NodeGit;

async function sh(g: NodeGit, args: string[]) {
  const r = await g.run(args);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

async function commitFile(g: NodeGit, path: string, text: string, message: string) {
  mkdirSync(join(g.cwd, path, ".."), { recursive: true });
  writeFileSync(join(g.cwd, path), text);
  await sh(g, ["add", "--", path]);
  await sh(g, ["commit", "-q", "-m", message]);
}

/** A bare "GitHub" remote named like the launchpad's, and a workspace cloned from it */
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "factory-release-"));
  remote = join(root, "UrakFerraz", "next-strapi-launchpad.git");
  mkdirSync(remote, { recursive: true });
  await sh(new NodeGit(remote), ["init", "-q", "--bare", "-b", "production"]);
  dir = join(root, "launchpad");
  mkdirSync(dir);
  git = new NodeGit(dir);
  await sh(git, ["init", "-q", "-b", "production"]);
  await sh(git, ["config", "user.email", "test@example.com"]);
  await sh(git, ["config", "user.name", "Test"]);
  writeFileSync(join(dir, ".gitignore"), ".factory/\n");
  await commitFile(git, "README.md", "launchpad\n", "base");
  await sh(git, ["remote", "add", "origin", remote]);
  await sh(git, ["push", "-q", "origin", "production"]);
  await sh(git, ["checkout", "-q", "-b", BRANCH]);
  await commitFile(git, "next/page.tsx", "export default 1;\n", "layout fix");
  await sh(git, ["checkout", "-q", "production"]);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function remoteSha(branch: string) {
  return sh(new NodeGit(remote), ["rev-parse", `refs/heads/${branch}`]).catch(() => "");
}

function fakeDeployer(opts: { deploy?: DeployerJob["state"]; imagesAfter?: number } = {}) {
  const calls: string[] = [];
  let polls = 0;
  const job = (action: string, state: DeployerJob["state"]): DeployerJob => ({
    id: "11111111-1111-1111-1111-111111111111",
    action,
    state,
    log: [`${action} done`],
  });
  const deployer: Deployer = {
    url: "http://deployer.test",
    status: async () => ({ running: { next: PREVIOUS, strapi: PREVIOUS }, envTag: PREVIOUS }),
    history: async () => [],
    images: async (tag) => {
      calls.push(`images ${tag.slice(0, 7)}`);
      const ready = ++polls > (opts.imagesAfter ?? 0);
      return { ready, next: ready, strapi: ready };
    },
    deploy: async (tag, onLine) => {
      calls.push(`deploy ${tag.slice(0, 7)}`);
      onLine?.("deploying");
      return job("deploy", opts.deploy ?? "ok");
    },
    rollback: async (tag) => {
      calls.push(`rollback ${tag}`);
      return job("rollback", "ok");
    },
  };
  return { deployer, calls };
}

function releaseEnv(deployer: Deployer | undefined, extra: Partial<ReleaseEnv> = {}): ReleaseEnv {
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
    env: { LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN: "token" },
    sleep: async () => {},
    ...extra,
  };
}

const qa = (passed: boolean) =>
  scriptedMember("prod_qa", [
    envelopeText({
      status: "success",
      passed,
      summary: passed ? "production works" : "the hero overflows",
      checked_urls: ["https://lp.test/en"],
      problems: passed ? [] : [{ where: "/en 375", problem: "overflows", severity: "blocking" }],
    }),
  ]);

async function release(opts: {
  prompt?: string;
  rel: ReleaseEnv;
  qaPasses?: boolean;
  content?: ReturnType<typeof scriptedMember>;
  qaMember?: ReturnType<typeof scriptedMember>;
}) {
  const members = {
    prod_qa: opts.qaMember ?? qa(opts.qaPasses ?? true),
    content_editor_prod:
      opts.content ??
      scriptedMember("content_editor_prod", [
        envelopeText({ status: "success", content_status: "draft" }),
      ]),
  };
  const { run, recorder } = makeRun({ dir, git, members, adw: "lp_release", config: CONFIG });
  const env: AdwEnv = {
    run,
    quality: {
      runTests: async () => {
        throw new Error("no tests in a release");
      },
      runQuality: async () => {
        throw new Error("no checks in a release");
      },
    },
    changes: {
      capture: async () => {
        throw new Error("no change set in a release");
      },
    },
    git: { rev: async () => "a".repeat(40) },
    release: opts.rel,
  };
  let error: unknown;
  let result: Awaited<ReturnType<typeof lpRelease>> | undefined;
  try {
    result = await lpRelease(env, { prompt: opts.prompt ?? `Release ${BRANCH}` });
  } catch (e) {
    error = e;
  }
  run.finish(result?.accepted ?? false, error instanceof Error ? error.message : "");
  return { names: recorder.phaseNames(), result, error, members, run };
}

describe("lp_release helpers", () => {
  it("finds the aos/* branch the request names", () => {
    expect(releaseBranch("Release aos/card-1 please")).toBe("aos/card-1");
    expect(releaseBranch("publish `aos/lp-summer`.")).toBe("aos/lp-summer");
    expect(releaseBranch("release production")).toBeUndefined();
    expect(releaseBranch("release main")).toBeUndefined();
  });

  it("finds the landings a release brings by their specs", () => {
    expect(
      landingSlugs([
        "specs/ds_landing_summer.md",
        "specs/ds_landing_summer_v2.md",
        "specs/ds_component_quote.md",
        "next/app/page.tsx",
      ]),
    ).toEqual(["summer"]);
  });

  it("holds every public answer to its status and to noindex", () => {
    const ok = { status: 200, robots: "noindex, nofollow", body: "Disallow: /" };
    expect(publicProblem("/en", ok, { status: 200 })).toBeUndefined();
    expect(publicProblem("/en", { ...ok, status: 500 }, { status: 200 })).toContain("500");
    expect(publicProblem("/en", { ...ok, robots: "" }, { status: 200 })).toContain("noindex");
    expect(
      publicProblem(
        "/robots.txt",
        { ...ok, body: "Allow: /" },
        { status: 200, body: "Disallow: /" },
      ),
    ).toContain("Disallow");
  });

  it("pushBranch refuses a branch outside the allowed ones before git runs", async () => {
    await expect(
      pushBranch(git, {
        remote: "origin",
        source: "HEAD",
        branch: "main",
        allowed: /^production$/,
      }),
    ).rejects.toBeInstanceOf(BlockedError);
  });
});

describe("lp_release", () => {
  it("rebases, pushes, waits for the images, deploys, smoke tests and checks production", async () => {
    const base = await remoteSha("production");
    // production moved since the branch was cut: the release rebases onto it
    await commitFile(git, "CHANGELOG.md", "hotfix\n", "hotfix on production");
    await sh(git, ["push", "-q", "origin", "production"]);
    const hotfix = await remoteSha("production");
    const { deployer, calls } = fakeDeployer({ imagesAfter: 2 });
    const { names, result, error } = await release({ rel: releaseEnv(deployer) });

    expect(error).toBeUndefined();
    expect(result?.accepted).toBe(true);
    expect(names).toEqual([
      "request",
      "preflight",
      "rebase",
      "push",
      "wait_build",
      "deploy",
      "smoke",
      "qa_prod",
    ]);
    const head = await remoteSha("production");
    expect(head).not.toBe(base);
    expect(await remoteSha(BRANCH)).toBe(head);
    expect(result?.outputs).toEqual({
      released: { sha: head, from: PREVIOUS, base: hotfix, url: "https://lp.test" },
    });
    // The rebased head holds both the hotfix and the branch's change
    const files = await sh(new NodeGit(remote), ["ls-tree", "-r", "--name-only", head]);
    expect(files).toContain("CHANGELOG.md");
    expect(files).toContain("next/page.tsx");
    expect(calls).toEqual([
      `images ${head.slice(0, 7)}`,
      `images ${head.slice(0, 7)}`,
      `images ${head.slice(0, 7)}`,
      `deploy ${head.slice(0, 7)}`,
    ]);
    expect(result?.note).toContain(head.slice(0, 7));
    // The worktree is gone and the dev checkout never moved
    expect(existsSync(join(dir, ".factory/runtime/sessions/abc12345/release"))).toBe(false);
    expect(await sh(git, ["branch", "--show-current"])).toBe("production");
  });

  it("puts production's branch back when the deployer rolled its own deploy back", async () => {
    const base = await remoteSha("production");
    const { deployer, calls } = fakeDeployer({ deploy: "rolled-back" });
    const { names, result } = await release({ rel: releaseEnv(deployer) });

    expect(result?.accepted).toBe(false);
    expect(result?.reason).toContain("rolled-back");
    expect(names.at(-1)).toBe("rollback");
    expect(await remoteSha("production")).toBe(base);
    // The deployer already runs the previous tag: no second rollback
    expect(calls.filter((c) => c.startsWith("rollback"))).toEqual([]);
  });

  it("rolls back the deploy and the branch when production's browser check fails", async () => {
    const base = await remoteSha("production");
    const { deployer, calls } = fakeDeployer();
    const { names, result } = await release({ rel: releaseEnv(deployer), qaPasses: false });

    expect(result?.accepted).toBe(false);
    expect(result?.reason).toContain("overflows");
    expect(names.slice(-2)).toEqual(["qa_prod", "rollback"]);
    expect(calls.at(-1)).toBe(`rollback ${PREVIOUS}`);
    expect(await remoteSha("production")).toBe(base);
  });

  describe("a release whose commits expect a page to answer 404", () => {
    const MISSING = "https://lp.test/en/no-such-page";
    beforeEach(async () => {
      await sh(git, ["checkout", "-q", BRANCH]);
      await commitFile(
        git,
        "next/app/not-found.tsx",
        "export default 1;\n",
        "fix: missing pages answer 404\n\nExpect-404: /en/no-such-page",
      );
      await sh(git, ["checkout", "-q", "production"]);
    });
    /** Production's QA opens the missing page, and the browser logs its 404 */
    const qaLogs404 = () =>
      scriptedMember("prod_qa", [
        () => {
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          mkdirSync(join(dir, PLAYWRIGHT_OUTPUT), { recursive: true });
          writeFileSync(
            join(dir, PLAYWRIGHT_OUTPUT, `console-${stamp}.log`),
            `[       9ms] [ERROR] Failed to load resource: the server responded with a status of 404 (Not Found) @ ${MISSING}:1\n`,
          );
          return envelopeText({ status: "success", passed: true, checked_urls: [MISSING] });
        },
      ]);
    const probeMissing =
      (status: number): ReleaseEnv["probe"] =>
      async (url) => ({
        status: url.endsWith("/mcp") ? 404 : url === MISSING ? status : 200,
        robots: "noindex, nofollow",
        body: url.endsWith("robots.txt") ? "User-agent: *\nDisallow: /\n" : "<html></html>",
      });

    it("expects that 404 from the browser, and checks the page answers 404 in production", async () => {
      const { deployer } = fakeDeployer();
      const { result, error, members } = await release({
        rel: releaseEnv(deployer, { probe: probeMissing(404) }),
        qaMember: qaLogs404(),
      });
      expect(error).toBeUndefined();
      expect(result?.accepted).toBe(true);
      expect(members.prod_qa.asked[0]).toContain(`${MISSING} (must answer 404`);
    });

    it("rolls back when that page still answers 200 in production", async () => {
      const base = await remoteSha("production");
      const { deployer, calls } = fakeDeployer();
      const { result, names } = await release({
        rel: releaseEnv(deployer, { probe: probeMissing(200) }),
        qaMember: qaLogs404(),
      });
      expect(result?.accepted).toBe(false);
      expect(names.slice(-2)).toEqual(["qa_prod", "rollback"]);
      expect(calls.at(-1)).toBe(`rollback ${PREVIOUS}`);
      expect(await remoteSha("production")).toBe(base);
    });
  });

  it("rolls back when the public smoke test finds noindex missing", async () => {
    const { deployer, calls } = fakeDeployer();
    const rel = releaseEnv(deployer, {
      probe: async (url) => ({
        status: url.endsWith("/mcp") ? 404 : 200,
        robots: url.includes("/en") ? "" : "noindex",
        body: "Disallow: /",
      }),
    });
    const { names, result } = await release({ rel });

    expect(result?.reason).toContain("noindex");
    expect(names).not.toContain("qa_prod");
    expect(calls.at(-1)).toBe(`rollback ${PREVIOUS}`);
  });

  it("publishes a landing the release brings, in production, before the browser check", async () => {
    await sh(git, ["checkout", "-q", BRANCH]);
    await commitFile(git, "specs/ds_landing_summer.md", "# Summer\n", "landing summer");
    await sh(git, ["checkout", "-q", "production"]);
    const content = scriptedMember("content_editor_prod", [
      envelopeText({ status: "success", single_type: "summer", content_status: "published" }),
    ]);
    const { deployer } = fakeDeployer();
    const { names, result, members } = await release({ rel: releaseEnv(deployer), content });

    expect(result?.accepted).toBe(true);
    expect(names.slice(-2)).toEqual(["content_prod", "qa_prod"]);
    expect(content.asked[0]).toContain("context_handoff/release/summer.md");
    expect(members.prod_qa.asked[0]).toContain("https://lp.test/summer");
  });

  it("stops before pushing a landing release when production's Strapi token is missing", async () => {
    await sh(git, ["checkout", "-q", BRANCH]);
    await commitFile(git, "specs/ds_landing_summer.md", "# Summer\n", "landing summer");
    await sh(git, ["checkout", "-q", "production"]);
    const base = await remoteSha("production");
    const { deployer } = fakeDeployer();
    const { error, names } = await release({ rel: releaseEnv(deployer, { env: {} }) });

    expect(error).toBeInstanceOf(BlockedError);
    expect(String(error)).toContain("LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN");
    expect(names).toEqual(["request", "preflight"]);
    expect(await remoteSha("production")).toBe(base);
  });

  it("refuses to start without a deployer, a named branch, or the launchpad's own remote", async () => {
    expect((await release({ rel: releaseEnv(undefined) })).error).toBeInstanceOf(BlockedError);
    const { deployer } = fakeDeployer();
    expect(
      (await release({ rel: releaseEnv(deployer), prompt: "release it" })).error,
    ).toBeInstanceOf(BlockedError);
    await sh(git, ["remote", "set-url", "origin", join(root, "strapi", "launchpad.git")]);
    const wrong = await release({ rel: releaseEnv(deployer) });
    expect(String(wrong.error)).toContain("not the launchpad's own repository");
  });

  it("releases a branch pushed from somewhere else, fetching it from the remote", async () => {
    await sh(git, ["push", "-q", "origin", BRANCH]);
    const pushed = await remoteSha(BRANCH);
    await sh(git, ["branch", "-q", "-D", BRANCH]);
    const { deployer } = fakeDeployer();
    const { result, error } = await release({ rel: releaseEnv(deployer) });

    expect(error).toBeUndefined();
    expect(result?.accepted).toBe(true);
    expect(await remoteSha("production")).toBe(pushed);
  });

  it("refuses a branch that is neither in the workspace nor on the remote", async () => {
    await sh(git, ["branch", "-q", "-D", BRANCH]);
    const { error, names } = await release({ rel: releaseEnv(fakeDeployer().deployer) });
    expect(String(error)).toContain(`there is no branch ${BRANCH}`);
    expect(names).toEqual(["request", "preflight"]);
  });

  it("stops without pushing when the branch does not rebase cleanly", async () => {
    await commitFile(git, "next/page.tsx", "export default 2;\n", "conflicting change");
    await sh(git, ["push", "-q", "origin", "production"]);
    const base = await remoteSha("production");
    const { deployer, calls } = fakeDeployer();
    const { error, names } = await release({ rel: releaseEnv(deployer) });

    expect(error).toBeInstanceOf(BlockedError);
    expect(String(error)).toContain("next/page.tsx");
    expect(names).toEqual(["request", "preflight", "rebase"]);
    expect(await remoteSha("production")).toBe(base);
    expect(await remoteSha(BRANCH)).toBe("");
    expect(calls).toEqual([]);
  });

  it("checks the pages the plan names", () => {
    expect(PUBLIC_SMOKE).toEqual(["/en", "/fr", "/en/blog", "/en/products", "/design-system"]);
  });
});
