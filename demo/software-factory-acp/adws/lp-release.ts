import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEPLOY_OWNER, GIT_OWNER, QUALITY_OWNER } from "../adw-catalog.ts";
import { type EnvLookup, validateConfig } from "../config.ts";
import { ContentOutput, type Qa, QaOutput } from "../data-types.ts";
import type { Deployer, DeployerJob } from "../deployer-client.ts";
import { consoleClean, qaConsistent } from "../design-system-gates.ts";
import { BlockedError } from "../errors.ts";
import { type Gate, GateReport } from "../gates.ts";
import {
  type Git,
  NodeGit,
  pushBranch,
  refExists,
  remoteBranchSha,
  remoteUrl,
  rev,
} from "../git.ts";
import { CancelledError, type PhaseHandle } from "../runner.ts";
import type { StrapiMcp } from "../strapi-content.ts";
import { request } from "./helpers.ts";
import type { AdwEnv, AdwFn } from "./types.ts";

/**
 * ADW lp_release -- puts an approved launchpad branch (`aos/<card>`) in production.
 *
 * preflight -> rebase onto production (in a worktree of its own: the dev servers' checkout is
 * never touched) -> push the branch and production -> wait for GitHub Actions' images -> deploy
 * through the deployer (which smoke tests inside and undoes its own failed deploy) -> smoke test
 * from the internet, noindex included -> the content of each new landing written and published
 * in production's Strapi -> a browser check of production -> on any failure after the push:
 * rollback (the previous tag running again, and production's branch back where it was).
 *
 * Only code pushes, never an agent, and only to aos/* and production.
 */

/** The branches lp_release may push */
export const RELEASE_BRANCH = /^aos\/[A-Za-z0-9._/-]+$/;
export const PRODUCTION = "production";
export const PRODUCTION_BRANCH = /^production$/;
/** The launchpad's own repository: a release never pushes anywhere else */
export const LAUNCHPAD_REPO = /[/:]UrakFerraz\/next-strapi-launchpad(\.git)?$/;
/** A landing's spec, as ds_landing copies it into the repo (planning.ts specPath) */
const LANDING_SPEC = /^specs\/ds_landing_(.+?)(?:_v\d+)?\.md$/;

/** What a release reaches outside git: the deployer and production, injected for tests. */
export interface ReleaseEnv {
  deployer: Deployer | undefined;
  /** The workspace's remote for the launchpad repository */
  remote: string;
  /** The public site and CMS */
  siteUrl: string;
  cmsUrl: string;
  /** One GET from outside, as a visitor's browser makes it */
  probe(url: string): Promise<{ status: number; robots: string; body: string }>;
  /** How long GitHub Actions may take, and how often to look */
  imageWaitMs: number;
  imagePollMs: number;
  /** How long the public smoke test retries before it fails */
  smokeWaitMs: number;
  /** For checking content_editor_prod's MCP settings (its admin token) */
  env: EnvLookup;
  /** Uploads one file to production's media library (lp_content's attachments) */
  uploadMedia(path: string): Promise<{ id: number; name: string; url: string }>;
  /** Production's Strapi MCP, for the writes lp_content makes from its editor's field edits */
  contentMcp(): StrapiMcp;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

/** The pages every release checks from the internet */
export const PUBLIC_SMOKE = ["/en", "/fr", "/en/blog", "/en/products", "/design-system"];

/** The aos/* branch the request names */
export function releaseBranch(prompt: string): string | undefined {
  const m = /(?:^|\s|`)(aos\/[A-Za-z0-9._/-]+)/.exec(prompt);
  const branch = m?.[1]?.replace(/[.`]+$/, "");
  return branch && RELEASE_BRANCH.test(branch) ? branch : undefined;
}

/** The landings (slugs) whose spec the release adds or changes */
export function landingSlugs(files: string[]): string[] {
  const slugs = files.map((f) => LANDING_SPEC.exec(f)?.[1]).filter((s): s is string => !!s);
  return [...new Set(slugs)].sort();
}

/**
 * The commit trailer naming a page a change makes answer 404 (`Expect-404: /en/x`). lp_change
 * writes it; the release expects that 404 in production: QA's browser logs it, and the page must
 * answer 404 there.
 */
export const EXPECT_404 = "Expect-404";

/** The paths the release's commits expect to answer 404, from their Expect-404 trailers */
export async function expected404(g: Git, base: string, head: string): Promise<string[]> {
  const out = await git(
    g,
    ["log", `--format=%(trailers:key=${EXPECT_404},valueonly,separator=%x0A)`, `${base}..${head}`],
    "git log",
  );
  const paths = out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("/"));
  return [...new Set(paths)];
}

/** Each page the release expects missing answers 404 in production */
export function answer404(rel: ReleaseEnv, urls: string[]): Gate {
  return {
    name: "pages_answer_404",
    async run() {
      const report = new GateReport();
      for (const url of urls) {
        const { status } = await rel.probe(url);
        report.check(url, status === 404, `answers ${status}, and the release says 404`);
      }
      return report;
    },
  };
}

interface Release {
  branch: string;
  /** production's sha on the remote before the release */
  base: string;
  /** the tag running in production before the release */
  previousTag: string;
  landings: string[];
  /** the rebased head: what is pushed and deployed */
  head?: string;
  worktree?: string;
  pushed: boolean;
  deployed: boolean;
}

function releaseOf(env: AdwEnv): ReleaseEnv {
  if (!env.release) throw new Error("lp_release needs env.release (adwEnv provides it)");
  return env.release;
}

async function git(g: Git, args: string[], what: string): Promise<string> {
  const r = await g.run(args);
  if (r.code !== 0) throw new Error(`${what}: ${(r.stderr.trim() || r.stdout.trim()).slice(-600)}`);
  return r.stdout.trim();
}

/** Everything checked before anything is pushed: a release that cannot finish never starts. */
function preflight(env: AdwEnv, rel: ReleaseEnv, branch: string): Promise<Release> {
  const { run } = env;
  return run.phase(
    {
      name: "preflight",
      kind: "code",
      owner: QUALITY_OWNER,
      description: "Check the deployer, the remote and the branch before anything is pushed",
    },
    async (ph) => {
      if (!rel.deployer) {
        throw new BlockedError(
          "no deployer here (DEPLOYER_TOKEN is not set): a release runs in aos-app on the server",
        );
      }
      const status = await rel.deployer.status().catch((error: unknown) => {
        throw new BlockedError(error instanceof Error ? error.message : String(error));
      });
      if (status.job)
        throw new BlockedError(`the deployer is busy (${status.job.action}): retry when it ends`);
      const previousTag = status.running.next;
      if (!previousTag || previousTag !== status.running.strapi) {
        throw new BlockedError(
          `production runs mixed tags (next ${status.running.next}, strapi ${status.running.strapi}): fix that with lp.sh first`,
        );
      }
      const url = await remoteUrl(run.git, rel.remote);
      if (!url || !LAUNCHPAD_REPO.test(url)) {
        throw new BlockedError(
          `remote ${rel.remote} is ${url ?? "missing"}, not the launchpad's own repository`,
        );
      }
      if (!(await refExists(run.git, `refs/heads/${branch}`))) {
        // pushed from somewhere else (a person's machine): release what GitHub has
        if (!(await remoteBranchSha(run.git, rel.remote, branch))) {
          throw new BlockedError(
            `there is no branch ${branch} in ${run.workspace} nor on ${rel.remote}`,
          );
        }
        await git(
          run.git,
          ["fetch", "-q", rel.remote, `refs/heads/${branch}:refs/heads/${branch}`],
          "git fetch",
        );
        ph.log({ fetched: `${branch} from ${rel.remote}` });
      }
      const tracking = `refs/remotes/${rel.remote}/${PRODUCTION}`;
      await git(
        run.git,
        ["fetch", "-q", rel.remote, `+refs/heads/${PRODUCTION}:${tracking}`],
        "git fetch",
      );
      const base = await rev(run.git, tracking);
      if (!base) throw new BlockedError(`${rel.remote} has no ${PRODUCTION} branch`);
      const ahead = Number(
        await git(run.git, ["rev-list", "--count", `${base}..${branch}`], "git rev-list"),
      );
      if (ahead === 0) throw new BlockedError(`${branch} has nothing that ${PRODUCTION} lacks`);
      const files = (
        await git(run.git, ["diff", "--name-only", `${base}...${branch}`], "git diff")
      ).split("\n");
      const landings = landingSlugs(files);
      if (landings.length > 0) {
        const problems = validateConfig(run.cfg, ["content_editor_prod"], rel.env);
        if (problems.length > 0) {
          throw new BlockedError(
            `the release brings landing content (${landings.join(", ")}), and production's content editor can't run: ${problems.join("; ")}`,
          );
        }
      }
      ph.log({
        branch,
        ahead,
        base,
        previous_tag: previousTag,
        landings: landings.join(", ") || "none",
      });
      ph.phase.summary = `${branch}: ${ahead} commit(s) over ${PRODUCTION} · running ${previousTag.slice(0, 7)}`;
      return { branch, base, previousTag, landings, pushed: false, deployed: false };
    },
  );
}

/** Rebases the branch onto production in a worktree under the run's folder. */
function rebase(env: AdwEnv, release: Release): Promise<void> {
  const { run } = env;
  return run.phase(
    {
      name: "rebase",
      kind: "code",
      owner: GIT_OWNER,
      description: `Rebase ${release.branch} onto ${PRODUCTION}, away from the dev servers' checkout`,
    },
    async (ph) => {
      const dir = join(run.sessionDir, "release");
      mkdirSync(run.sessionDir, { recursive: true });
      await git(
        run.git,
        ["worktree", "add", "-q", "--detach", dir, release.branch],
        "git worktree add",
      );
      release.worktree = dir;
      const wt = new NodeGit(dir);
      const r = await wt.run(["rebase", release.base]);
      if (r.code !== 0) {
        const conflicts = (await wt.run(["diff", "--name-only", "--diff-filter=U"])).stdout
          .trim()
          .split("\n");
        await wt.run(["rebase", "--abort"]);
        throw new BlockedError(
          `${release.branch} does not rebase cleanly onto ${PRODUCTION} (${conflicts.filter(Boolean).join(", ") || r.stderr.trim().slice(-300)}): rebase it by hand, or run its ADW again`,
        );
      }
      const head = await rev(wt, "HEAD");
      if (!head) throw new Error("the rebased HEAD does not resolve");
      release.head = head;
      ph.log({ head, worktree: dir });
      ph.phase.summary = `${release.branch} @ ${head.slice(0, 7)} on ${PRODUCTION} @ ${release.base.slice(0, 7)}`;
    },
  );
}

/** Pushes the rebased branch (moved with a lease) and production (fast-forward only). */
function push(env: AdwEnv, rel: ReleaseEnv, release: Release): Promise<void> {
  const { run } = env;
  return run.phase(
    {
      name: "push",
      kind: "code",
      owner: GIT_OWNER,
      description: `Push ${release.branch} and fast-forward ${PRODUCTION}, which starts GitHub Actions' build`,
    },
    async (ph) => {
      const wt = new NodeGit(release.worktree as string);
      const expect = await remoteBranchSha(wt, rel.remote, release.branch);
      await pushBranch(wt, {
        remote: rel.remote,
        source: "HEAD",
        branch: release.branch,
        allowed: RELEASE_BRANCH,
        expect,
      });
      await pushBranch(wt, {
        remote: rel.remote,
        source: "HEAD",
        branch: PRODUCTION,
        allowed: PRODUCTION_BRANCH,
      });
      release.pushed = true;
      // The local branch follows, unless it is checked out (then its next run sees the remote's)
      const moved = await run.git.run(["branch", "-f", release.branch, release.head as string]);
      ph.log({
        pushed: release.head,
        local_branch: moved.code === 0 ? "moved" : "checked out, left",
      });
      ph.phase.summary = `${PRODUCTION} → ${(release.head as string).slice(0, 7)}`;
    },
  );
}

/** Waits until GitHub Actions has pushed both images of the head to GHCR. */
function waitBuild(env: AdwEnv, rel: ReleaseEnv, release: Release): Promise<void> {
  return waitImages(env, rel, release.head as string);
}

/**
 * The `wait_build` phase: until GitHub Actions has pushed both images of HEAD to GHCR, which is
 * also the proof that Next and Strapi build. Fails after `rel.imageWaitMs`.
 */
export function waitImages(env: AdwEnv, rel: ReleaseEnv, head: string): Promise<void> {
  const { run } = env;
  return run.phase(
    {
      name: "wait_build",
      kind: "code",
      owner: DEPLOY_OWNER,
      description: `Wait for GitHub Actions to build ${head.slice(0, 7)}'s images`,
    },
    async (ph) => {
      const deployer = rel.deployer as Deployer;
      const started = Date.now();
      for (;;) {
        run.checkCancelled();
        const images = await deployer.images(head);
        if (images.ready) break;
        if (Date.now() - started > rel.imageWaitMs) {
          throw new Error(
            `GitHub Actions has not pushed ${head.slice(0, 7)}'s images after ${Math.round(rel.imageWaitMs / 60_000)} min (next ${images.next ? "ready" : "missing"}, strapi ${images.strapi ? "ready" : "missing"}): the build failed or is still queued; look at the repository's Actions run`,
          );
        }
        await rel.sleep(rel.imagePollMs, run.signal);
      }
      const minutes = ((Date.now() - started) / 60_000).toFixed(1);
      ph.log({ tag: head, waited_min: minutes });
      ph.phase.summary = `images ready after ${minutes} min`;
    },
  );
}

export function jobPhase(
  env: AdwEnv,
  ph: PhaseHandle,
  start: (onLine: (line: string) => void) => Promise<DeployerJob>,
): Promise<DeployerJob> {
  return start((line) => env.run.activity(ph.phase, line)).then((job) => {
    ph.log({ job: job.id, state: job.state, log: job.log.join("\n") });
    return job;
  });
}

/** The deploy itself: the deployer backs up, starts the tag, smoke tests and undoes a failure. */
function deploy(env: AdwEnv, rel: ReleaseEnv, release: Release): Promise<void> {
  const { run } = env;
  const head = release.head as string;
  return run.phase(
    {
      name: "deploy",
      kind: "code",
      owner: DEPLOY_OWNER,
      description: `Deploy ${head.slice(0, 7)} through the deployer, which backs up and smoke tests`,
    },
    async (ph) => {
      const job = await jobPhase(env, ph, (onLine) =>
        (rel.deployer as Deployer).deploy(head, onLine, run.signal),
      );
      ph.phase.summary = `deployer: ${job.state}`;
      if (job.state === "ok") {
        release.deployed = true;
        return;
      }
      // rolled-back: the previous tag already runs again; failed: the rollback phase makes sure
      release.deployed = job.state === "failed";
      throw new Error(
        `the deploy of ${head.slice(0, 7)} ended ${job.state}: ${job.log.slice(-3).join(" | ")}`,
      );
    },
  );
}

/** What the public smoke test found wrong with one response */
export function publicProblem(
  path: string,
  res: { status: number; robots: string; body: string },
  expect: { status: number; body?: string },
): string | undefined {
  if (res.status !== expect.status)
    return `${path}: ${res.status || "no answer"}, expected ${expect.status}`;
  if (!/noindex/i.test(res.robots)) return `${path}: no X-Robots-Tag noindex`;
  if (expect.body && !res.body.includes(expect.body)) return `${path}: lacks "${expect.body}"`;
  return undefined;
}

/** The site and the CMS from the internet, through Caddy: up, and still out of search engines. */
export function smoke(env: AdwEnv, rel: ReleaseEnv): Promise<void> {
  const { run } = env;
  return run.phase(
    {
      name: "smoke",
      kind: "code",
      owner: QUALITY_OWNER,
      description: "Open the site and the CMS from the internet: up, noindex, MCP closed",
    },
    async (ph) => {
      const checks: Array<[string, { status: number; body?: string }]> = [
        ...PUBLIC_SMOKE.map((p): [string, { status: number }] => [
          `${rel.siteUrl}${p}`,
          { status: 200 },
        ]),
        [`${rel.siteUrl}/robots.txt`, { status: 200, body: "Disallow: /" }],
        [`${rel.cmsUrl}/admin`, { status: 200 }],
        [`${rel.cmsUrl}/robots.txt`, { status: 200, body: "Disallow: /" }],
        [`${rel.cmsUrl}/mcp`, { status: 404 }],
      ];
      const started = Date.now();
      let problems: string[] = [];
      for (;;) {
        problems = [];
        for (const [url, expect] of checks) {
          const problem = publicProblem(url, await rel.probe(url), expect);
          if (problem) problems.push(problem);
        }
        if (problems.length === 0 || Date.now() - started > rel.smokeWaitMs) break;
        await rel.sleep(10_000, run.signal);
      }
      ph.log({ checked: checks.length, problems: problems.join("; ") || "none" });
      if (problems.length > 0)
        throw new Error(`the public smoke test failed: ${problems.join("; ")}`);
      ph.phase.summary = `${checks.length} URLs up, noindex on each, /mcp closed`;
    },
  );
}

/** content_editor_prod's report must say the landing it was given is published */
export function publishedFor(slug: string): Gate {
  return {
    name: "published_in_production",
    run(envelope) {
      const report = new GateReport();
      report.check(
        "single type",
        envelope.single_type === slug,
        `reported ${String(envelope.single_type)}, expected ${slug}`,
      );
      return report.check(
        "published",
        envelope.content_status === "published",
        `content_status is ${String(envelope.content_status)}: production's landing must be published`,
      );
    },
  };
}

/** Writes and publishes each new landing's content in production, from its spec in the release. */
async function contentProd(env: AdwEnv, rel: ReleaseEnv, release: Release): Promise<void> {
  const { run } = env;
  const head = release.head as string;
  const wt = new NodeGit(release.worktree as string);
  const specs = (
    await git(wt, ["diff", "--name-only", `${release.base}...${head}`], "git diff")
  ).split("\n");
  for (const slug of release.landings) {
    const spec = specs
      .filter((f) => LANDING_SPEC.exec(f)?.[1] === slug)
      .sort()
      .at(-1) as string;
    // The spec as released, where the agent can read it whatever the dev checkout has
    const copy = join(run.contextHandoffDir, "release", `${slug}.md`);
    mkdirSync(join(run.contextHandoffDir, "release"), { recursive: true });
    writeFileSync(copy, await git(wt, ["show", `${head}:${spec}`], `git show ${spec}`));
    await run.phase(
      {
        name: release.landings.length === 1 ? "content_prod" : `content_prod_${slug}`,
        kind: "agent",
        owner: "content_editor_prod",
        retries: 1,
        description: `Write /${slug}'s content into production's Strapi from its spec, and publish it`,
      },
      (ph) =>
        ph.call({
          output: ContentOutput,
          prompt: `Publish the landing page ${slug} in production, as its spec says.`,
          vars: {
            workflow: "release",
            slug,
            spec_path: copy,
            site_url: rel.siteUrl,
            uploaded: "(none)",
          },
          gates: [publishedFor(slug)],
        }),
    );
  }
}

/** The release in a real browser, in production. */
async function qaProd(env: AdwEnv, rel: ReleaseEnv, release: Release, prompt: string): Promise<Qa> {
  const { run } = env;
  const urls = [...["/en", "/design-system"], ...release.landings.map((s) => `/${s}`)].map(
    (p) => `${rel.siteUrl}${p}`,
  );
  const missing = (await expected404(run.git, release.base, release.head as string)).map(
    (p) => `${rel.siteUrl}${p}`,
  );
  const list = [
    ...urls.map((u) => `- ${u}`),
    ...missing.map(
      (u) =>
        `- ${u} (must answer 404 with the site's not-found page: the release makes it so. The browser logs this 404 as a console error, which is expected here)`,
    ),
  ].join("\n");
  return run.phase(
    {
      name: "qa_prod",
      kind: "agent",
      owner: "prod_qa",
      retries: 1,
      description: "Open production in a browser at three widths and hold it to the release",
    },
    (ph) =>
      ph.call({
        output: QaOutput,
        prompt,
        vars: { urls: list, branch: release.branch },
        gates: [
          qaConsistent,
          consoleClean({ since: Date.now(), allow404: missing }),
          answer404(rel, missing),
        ],
      }),
  );
}

/** Undoes what a failed release changed: the previous tag running, production's branch back. */
function rollback(env: AdwEnv, rel: ReleaseEnv, release: Release, why: string): Promise<void> {
  const { run } = env;
  return run.phase(
    {
      name: "rollback",
      kind: "code",
      owner: DEPLOY_OWNER,
      description: `Put ${release.previousTag.slice(0, 7)} back in production, and ${PRODUCTION} back at ${release.base.slice(0, 7)}`,
    },
    async (ph) => {
      ph.log({ why });
      const undone: string[] = [];
      if (release.deployed) {
        const job = await jobPhase(env, ph, (onLine) =>
          (rel.deployer as Deployer).rollback(release.previousTag, onLine, run.signal),
        );
        if (job.state !== "ok") {
          throw new Error(
            `the rollback to ${release.previousTag.slice(0, 7)} ended ${job.state}: run lp.sh status and lp.sh logs`,
          );
        }
        undone.push(`running ${release.previousTag.slice(0, 7)}`);
      }
      if (release.pushed) {
        const wt = new NodeGit(release.worktree as string);
        await pushBranch(wt, {
          remote: rel.remote,
          source: release.base,
          branch: PRODUCTION,
          allowed: PRODUCTION_BRANCH,
          expect: release.head as string,
        });
        undone.push(`${PRODUCTION} at ${release.base.slice(0, 7)}`);
      }
      ph.phase.summary = undone.join(" · ") || "nothing to undo";
    },
  );
}

async function removeWorktree(env: AdwEnv, release: Release | undefined): Promise<void> {
  if (!release?.worktree) return;
  await env.run.git.run(["worktree", "remove", "--force", release.worktree]);
  rmSync(release.worktree, { recursive: true, force: true });
  await env.run.git.run(["worktree", "prune"]);
}

export const lpRelease: AdwFn = async (env, input) => {
  const rel = releaseOf(env);
  const branch = releaseBranch(input.prompt);
  await request(env, input, { branch: branch ?? "(none)" }, "Capture which branch to release");
  if (!branch) throw new BlockedError("name the branch to release, aos/<card>, in the request");

  const release = await preflight(env, rel, branch);
  try {
    await rebase(env, release);
    await push(env, rel, release);
    try {
      await waitBuild(env, rel, release);
      await deploy(env, rel, release);
      await smoke(env, rel);
      if (release.landings.length > 0) await contentProd(env, rel, release);
      const qa = await qaProd(env, rel, release, input.prompt);
      if (!qa.passed) {
        throw new Error(
          `production's browser check found blocking problems: ${qa.problems.map((p) => `${p.where}: ${p.problem}`).join("; ")}`,
        );
      }
    } catch (error) {
      // A cancelled run stops here: undoing a deploy is not the engineer's cancel. lp.sh rollback
      // puts the previous tag back; production's branch then needs resetting by hand.
      if (error instanceof CancelledError) throw error;
      const why = error instanceof Error ? error.message : String(error);
      await rollback(env, rel, release, why);
      const content = release.landings.length
        ? ` The content written for ${release.landings.join(", ")} stays in production's Strapi; with the previous code its page does not exist.`
        : "";
      return { accepted: false, reason: `${why} -- rolled back.${content}` };
    }
  } finally {
    await removeWorktree(env, release);
  }
  const pages = release.landings.map((s) => `${rel.siteUrl}/${s}`);
  return {
    accepted: true,
    note: `In production: ${(release.head as string).slice(0, 7)} at ${rel.siteUrl}${pages.length ? ` (${pages.join(", ")})` : ""}.`,
    outputs: {
      released: {
        sha: release.head as string,
        from: release.previousTag,
        base: release.base,
        url: rel.siteUrl,
      },
    },
  };
};
