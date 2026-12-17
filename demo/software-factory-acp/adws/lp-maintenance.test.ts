import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../config.ts";
import type { Deployer } from "../deployer-client.ts";
import { PLAYWRIGHT_OUTPUT } from "../design-system-gates.ts";
import { BlockedError } from "../errors.ts";
import { NodeGit } from "../git.ts";
import type { QualityResult } from "../quality.ts";
import type { Run } from "../runner.ts";
import type { StrapiMcp } from "../strapi-content.ts";
import {
  envelopeText,
  fakeSite,
  makeRun,
  reply,
  scriptedMember,
  TEST_DESIGN_GUIDE,
} from "../test-support.ts";
import { lpChange } from "./lp-change.ts";
import { lpContent } from "./lp-content.ts";
import { lpDeps } from "./lp-deps.ts";
import type { ReleaseEnv } from "./lp-release.ts";
import type { AdwEnv, AdwFn } from "./types.ts";

const CONFIG = loadConfig("design-system");
let root: string;
let dir: string;
let remote: string;
let git: NodeGit;

function put(path: string, text: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

async function sh(g: NodeGit, args: string[]) {
  const r = await g.run(args);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

/** A launchpad clone: its remote named like the launchpad's repository, production pushed */
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "factory-lp-"));
  remote = join(root, "UrakFerraz", "next-strapi-launchpad.git");
  mkdirSync(remote, { recursive: true });
  await sh(new NodeGit(remote), ["init", "-q", "--bare", "-b", "production"]);
  dir = join(root, "launchpad");
  mkdirSync(dir);
  git = new NodeGit(dir);
  await sh(git, ["init", "-q", "-b", "site/main"]);
  await sh(git, ["config", "user.email", "test@example.com"]);
  await sh(git, ["config", "user.name", "Test"]);
  put(".gitignore", ".factory/\n");
  put(TEST_DESIGN_GUIDE.path, TEST_DESIGN_GUIDE.text);
  put("next/package.json", '{ "dependencies": { "next": "16.0.0" } }\n');
  await sh(git, ["add", "-A"]);
  await sh(git, ["commit", "-q", "-m", "launchpad"]);
  await sh(git, ["remote", "add", "origin", remote]);
  await sh(git, ["push", "-q", "origin", "HEAD:refs/heads/production"]);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const green: QualityResult = { passed: true, checks: [], failures: [], artifacts: [] };

function fakeDeployer() {
  const images: string[] = [];
  const deployer: Deployer = {
    url: "http://deployer.test",
    status: async () => ({ running: {} }),
    history: async () => [],
    images: async (tag) => {
      images.push(tag);
      return { ready: true, next: true, strapi: true };
    },
    deploy: async () => {
      throw new Error("no deploy here");
    },
    rollback: async () => {
      throw new Error("no rollback here");
    },
  };
  return { deployer, images };
}

function releaseEnv(extra: Partial<ReleaseEnv> = {}): ReleaseEnv {
  return {
    deployer: undefined,
    remote: "origin",
    siteUrl: "https://lp.test",
    cmsUrl: "https://cms.test",
    probe: async () => ({ status: 200, robots: "noindex", body: "" }),
    imageWaitMs: 60_000,
    imagePollMs: 1,
    smokeWaitMs: 0,
    env: { LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN: "token" },
    sleep: async () => {},
    uploadMedia: async (path) => ({
      id: 7,
      name: path.split("/").at(-1) ?? "",
      url: "/uploads/x.png",
    }),
    contentMcp: () => fakeCms().mcp,
    ...extra,
  };
}

/** Production's Strapi through its MCP: one page, a write replaces its draft */
function fakeCms(opts: { lossy?: boolean } = {}) {
  const home = {
    documentId: "d1",
    slug: "homepage",
    dynamic_zone: [
      { __component: "dynamic-zone.hero", heading: "A", CTAs: [{ text: "Know more" }] },
      { __component: "dynamic-zone.brands", logos: [{ documentId: "l1" }, { documentId: "l2" }] },
    ],
  };
  const state = { draft: structuredClone(home), published: structuredClone(home) };
  const calls: string[] = [];
  const mcp: StrapiMcp = {
    tools: async () =>
      ["get_page", "update_page", "publish_page", "discard_page_draft"].map((name) => ({
        name,
        inputSchema: { properties: { documentId: {}, locale: {} } },
      })),
    call: async (name, args) => {
      calls.push(name);
      if (name === "get_page") {
        const doc = args.status === "published" ? state.published : state.draft;
        const same = JSON.stringify(state.draft) === JSON.stringify(state.published);
        return { data: { ...structuredClone(doc), status: same ? "published" : "modified" } };
      }
      if (name === "update_page") {
        const data = structuredClone(args.data) as typeof home;
        if (opts.lossy) (data.dynamic_zone[1] as { logos: unknown[] }).logos = [];
        state.draft = { ...data, documentId: "d1" };
      }
      if (name === "publish_page") state.published = structuredClone(state.draft);
      if (name === "discard_page_draft") state.draft = structuredClone(state.published);
      return { data: {} };
    },
  };
  return { mcp, state, calls };
}

const qa = (passed: boolean) =>
  scriptedMember("prod_qa", [
    envelopeText({
      status: "success",
      passed,
      summary: passed ? "works" : "broken",
      checked_urls: ["http://site.test/en"],
      problems: passed ? [] : [{ where: "/en 375", problem: "overflows", severity: "blocking" }],
    }),
  ]);

/** A builder that changes `file` and reports it */
function builder(file = "next/components/site/sections/hero.tsx") {
  let n = 0;
  return scriptedMember("ds_builder", [
    () => {
      put(file, `export const Hero = () => null; // ${++n}\n`);
      return envelopeText({ status: "success", summary: `changed ${file}`, changed_files: [file] });
    },
  ]);
}

const reviewer = () =>
  scriptedMember("ds_reviewer", [
    envelopeText({ status: "success", approved: true, summary: "meets it", findings: [] }),
  ]);
const committer = () =>
  scriptedMember("committer", [
    envelopeText({ status: "success", commit_message: "fix(site): hero" }),
  ]);

async function runAdw(
  adw: "lp_change" | "lp_deps" | "lp_content",
  fn: AdwFn,
  build: (run: () => Run) => Record<string, ReturnType<typeof scriptedMember>>,
  opts: {
    prompt?: string;
    branch?: string;
    rel?: ReleaseEnv;
    attachments?: string[];
    statuses?: Record<string, number>;
  } = {},
) {
  let theRun: Run | undefined;
  const members = build(() => theRun as Run);
  const { run, recorder } = makeRun({
    dir,
    git,
    members,
    adw,
    config: CONFIG,
    attachments: opts.attachments,
  });
  theRun = run;
  const env: AdwEnv = {
    run,
    quality: { runTests: async () => green, runQuality: async () => green },
    changes: {
      capture: async () => {
        throw new Error("no change set");
      },
    },
    git: { rev: async () => "a".repeat(40) },
    site: fakeSite({ statuses: opts.statuses }).site,
    release: opts.rel ?? releaseEnv(),
  };
  let error: unknown;
  let result: Awaited<ReturnType<AdwFn>> | undefined;
  try {
    result = await fn(env, {
      prompt: opts.prompt ?? "the hero overflows on phones",
      branch: opts.branch,
    });
  } catch (e) {
    error = e;
  }
  run.finish(result?.accepted ?? false, error instanceof Error ? error.message : "");
  return { names: recorder.phaseNames(), result, error, run, members, gates: recorder.gates };
}

const remoteSha = (branch: string) =>
  sh(new NodeGit(remote), ["rev-parse", `refs/heads/${branch}`]).catch(() => "");

/** The planner writes plan.md and plans a fix shown on /en */
function changePlanner(run: () => Run, extra: Record<string, unknown> = {}) {
  return scriptedMember("ds_planner", [
    () => {
      const handoff = run().contextHandoffDir;
      mkdirSync(handoff, { recursive: true });
      writeFileSync(join(handoff, "plan.md"), "# Plan: hero overflow\n");
      return envelopeText({
        status: "success",
        summary: "the hero's title has a fixed width",
        verdict: "build",
        kind: "fix",
        slug: "hero-overflow",
        spec: "hero.tsx:12 sets w-[640px]; use max-w-full",
        files: ["next/components/site/sections/hero.tsx"],
        qa_urls: ["http://site.test/en"],
        artifacts: [join(handoff, "plan.md")],
        ...extra,
      });
    },
  ]);
}

describe("lp_change", () => {
  function members(planner: ReturnType<typeof scriptedMember>) {
    return {
      ds_planner: planner,
      ds_builder: builder(),
      ds_reviewer: reviewer(),
      ds_qa: scriptedMember("ds_qa", [
        envelopeText({ status: "success", passed: true, checked_urls: ["http://site.test/en"] }),
      ]),
      committer: committer(),
    };
  }

  it("plans, builds, checks, reviews and checks in a browser on the card's branch, then pushes it", async () => {
    const {
      names,
      result,
      error,
      members: m,
    } = await runAdw("lp_change", lpChange, (run) => members(changePlanner(run)), {
      branch: "aos/card-9",
    });
    expect(error).toBeUndefined();
    expect(result?.accepted).toBe(true);
    expect(names.slice(0, 3)).toEqual(["request", "branch", "preflight"]);
    expect(names.slice(-3)).toEqual(["commit_message", "commit", "push"]);
    const head = await sh(git, ["rev-parse", "HEAD"]);
    expect(await remoteSha("aos/card-9")).toBe(head);
    expect(await remoteSha("production")).not.toBe(head);
    expect(await sh(git, ["branch", "--show-current"])).toBe("aos/card-9");
    expect(await sh(git, ["show", "--name-only", "--format=", "HEAD"])).toContain("hero.tsx");
    expect(m.ds_qa?.asked[0]).toContain("http://site.test/en");
    expect(result?.note).toContain("aos/card-9");
    expect(result?.outputs).toEqual({ branch: "aos/card-9" });
  });

  describe("a change that makes pages answer 404", () => {
    const MISSING = "http://site.test/en/no-such-page";
    const plan404 = { qa_urls: ["http://site.test/en", MISSING], expect_404: [MISSING] };
    /** QA opens the missing page, and the browser logs its 404 as a console error */
    const qaSeesMissing = () =>
      scriptedMember("ds_qa", [
        () => {
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          mkdirSync(join(dir, PLAYWRIGHT_OUTPUT), { recursive: true });
          writeFileSync(
            join(dir, PLAYWRIGHT_OUTPUT, `console-${stamp}.log`),
            `[      12ms] [ERROR] Failed to load resource: the server responded with a status of 404 (Not Found) @ ${MISSING}:1\n`,
          );
          return envelopeText({ status: "success", passed: true, checked_urls: plan404.qa_urls });
        },
      ]);

    it("expects the browser's 404 for those pages, and checks they answer 404", async () => {
      const {
        result,
        error,
        members: m,
      } = await runAdw(
        "lp_change",
        lpChange,
        (run) => ({ ...members(changePlanner(run, plan404)), ds_qa: qaSeesMissing() }),
        { statuses: { [MISSING]: 404 }, branch: "aos/card-9" },
      );
      expect(error).toBeUndefined();
      expect(result?.accepted).toBe(true);
      expect(m.ds_qa?.asked[0]).toContain(`${MISSING} (must answer 404`);
      // lp_release reads it back to expect the same 404 in production
      expect(await sh(git, ["log", "-1", "--format=%B"])).toContain("Expect-404: /en/no-such-page");
    });

    it("never passes a page the plan says is missing while it still answers 200", async () => {
      const { result, gates } = await runAdw(
        "lp_change",
        lpChange,
        (run) => ({ ...members(changePlanner(run, plan404)), ds_qa: qaSeesMissing() }),
        { branch: "aos/card-9" },
      );
      expect(result?.accepted).not.toBe(true);
      const failed = gates.filter((g) => g.gate === "pages_answer" && g.passed === false);
      expect(failed.length).toBeGreaterThan(0);
      expect(JSON.stringify(failed[0])).toContain("answers 200, and the plan says 404");
      expect(await remoteSha("aos/card-9")).toBe("");
    });

    it("refuses a plan whose 404 pages are not among the pages QA opens", async () => {
      const { error, names } = await runAdw("lp_change", lpChange, (run) =>
        members(changePlanner(run, { expect_404: [MISSING] })),
      );
      expect(String(error)).toContain("list it in qa_urls too");
      expect(names).not.toContain("build");
    });
  });

  it("stops for an answer, building and pushing nothing, when the request is unclear", async () => {
    const { names, error } = await runAdw("lp_change", lpChange, (run) =>
      members(changePlanner(run, { verdict: "unclear", question: "Which page?", qa_urls: [] })),
    );
    expect(error).toBeInstanceOf(BlockedError);
    expect(String(error)).toContain("Which page?");
    expect(names).not.toContain("build");
    expect(await remoteSha("aos/abc12345")).toBe("");
  });

  it("refuses a workspace that is not a launchpad clone", async () => {
    await sh(git, ["remote", "set-url", "origin", join(root, "other.git")]);
    const { error, names } = await runAdw("lp_change", lpChange, (run) =>
      members(changePlanner(run)),
    );
    expect(error).toBeInstanceOf(BlockedError);
    expect(names).toEqual(["request"]);
  });
});

describe("lp_deps", () => {
  it("updates, commits, pushes and waits for GitHub Actions to build both images", async () => {
    const { deployer, images } = fakeDeployer();
    const m = () => ({
      ds_builder: builder("next/package.json"),
      ds_reviewer: reviewer(),
      committer: committer(),
    });
    const { names, result, error } = await runAdw("lp_deps", lpDeps, m, {
      prompt: "update next to the latest patch",
      rel: releaseEnv({ deployer }),
    });
    expect(error).toBeUndefined();
    expect(result?.accepted).toBe(true);
    expect(names.slice(-4)).toEqual(["commit_message", "commit", "push", "wait_build"]);
    const head = await sh(git, ["rev-parse", "HEAD"]);
    expect(images).toEqual([head]);
    expect(await remoteSha("aos/abc12345")).toBe(head);
  });

  it("only reports when the request asks for a report: no commit, no push", async () => {
    const before = await sh(git, ["rev-parse", "HEAD"]);
    const reporter = scriptedMember("ds_builder", [
      envelopeText({
        status: "success",
        summary: "3 packages behind, none urgent",
        changed_files: [],
      }),
    ]);
    const { names, result } = await runAdw(
      "lp_deps",
      lpDeps,
      () => ({ ds_builder: reporter, ds_reviewer: reviewer(), committer: committer() }),
      { prompt: "report outdated dependencies" },
    );
    expect(result?.accepted).toBe(true);
    expect(result?.note).toContain("Nothing was updated");
    expect(names).not.toContain("commit");
    expect(await sh(git, ["rev-parse", "HEAD"])).toBe(before);
    expect(await remoteSha("aos/abc12345")).toBe("");
    // back on the branch it found, the empty aos/* branch gone
    expect(await sh(git, ["branch", "--show-current"])).toBe("site/main");
    expect(await sh(git, ["branch", "--list", "aos/*"])).toBe("");
  });
});

describe("lp_content", () => {
  const report = (pages = ["https://lp.test/en"], value: string | number = "B") =>
    envelopeText({
      status: "success",
      summary: "the hero title changes",
      edits: [
        {
          type: "page",
          document_id: "d1",
          locale: "en",
          path: "dynamic_zone.0.heading",
          value,
          what: "hero title: A → B",
        },
      ],
      pages,
    });
  const editor = (pages?: string[]) => scriptedMember("content_editor_prod", [report(pages)]);

  it("uploads the attachments, writes and publishes the edit, checks the pages from outside and in a browser", async () => {
    put("shots/banner.png", "png");
    const uploads: string[] = [];
    const cms = fakeCms();
    const rel = releaseEnv({
      uploadMedia: async (path) => {
        uploads.push(path);
        return { id: 42, name: "banner.png", url: "/uploads/banner.png" };
      },
      contentMcp: () => cms.mcp,
    });
    const {
      names,
      result,
      error,
      members: m,
    } = await runAdw(
      "lp_content",
      lpContent,
      () => ({ content_editor_prod: editor(), prod_qa: qa(true) }),
      {
        prompt: "swap the home banner for the attached one",
        rel,
        attachments: ["shots/banner.png"],
      },
    );
    expect(error).toBeUndefined();
    expect(result?.accepted).toBe(true);
    expect(names).toEqual([
      "request",
      "preflight",
      "upload_media",
      "content",
      "apply",
      "revalidate",
      "qa_prod",
    ]);
    expect(uploads).toEqual([join(dir, "shots/banner.png")]);
    expect(m.content_editor_prod?.asked[0]).toContain("#42 banner.png");
    expect(m.prod_qa?.asked[0]).toContain("https://lp.test/en");
    expect(cms.state.published.dynamic_zone[0]).toMatchObject({ heading: "B" });
    expect(cms.state.published.dynamic_zone[1]).toMatchObject({
      logos: [{ documentId: "l1" }, { documentId: "l2" }],
    });
    expect(result?.note).toContain("hero title: A → B");
  });

  it("fails, writing nothing more, when the editor wrote to Strapi itself", async () => {
    const cms = fakeCms();
    const wrote = scriptedMember("content_editor_prod", [
      reply(report(), { toolCalls: ["strapi: get_page", "strapi: update_page"] }),
      report(),
    ]);
    const { error, names } = await runAdw(
      "lp_content",
      lpContent,
      () => ({ content_editor_prod: wrote, prod_qa: qa(true) }),
      { rel: releaseEnv({ contentMcp: () => cms.mcp }) },
    );
    expect(String(error)).toContain("strapi: update_page");
    expect(String(error)).toContain("changed directly");
    expect(names).not.toContain("apply");
    expect(cms.calls).toEqual([]);
  });

  it("blocks, publishing nothing, when the write would lose a relation", async () => {
    const cms = fakeCms({ lossy: true });
    const { error, names } = await runAdw(
      "lp_content",
      lpContent,
      () => ({ content_editor_prod: editor(), prod_qa: qa(true) }),
      { rel: releaseEnv({ contentMcp: () => cms.mcp }) },
    );
    expect(error).toBeInstanceOf(BlockedError);
    expect(String(error)).toContain("dynamic_zone.1.logos");
    expect(names.at(-1)).toBe("apply");
    expect(cms.calls).toContain("discard_page_draft");
    expect(cms.calls).not.toContain("publish_page");
    expect(cms.state.published.dynamic_zone[0]).toMatchObject({ heading: "A" });
  });

  it("says the content is published but broken when the browser check fails", async () => {
    const { result } = await runAdw("lp_content", lpContent, () => ({
      content_editor_prod: editor(),
      prod_qa: qa(false),
    }));
    expect(result?.accepted).toBe(false);
    expect(result?.reason).toContain("published");
  });

  it("stops before any agent without production's Strapi token", async () => {
    const { error, names } = await runAdw(
      "lp_content",
      lpContent,
      () => ({ content_editor_prod: editor(), prod_qa: qa(true) }),
      { rel: releaseEnv({ env: {} }) },
    );
    expect(error).toBeInstanceOf(BlockedError);
    expect(names).toEqual(["request", "preflight"]);
  });

  it("fails when a changed page loses noindex", async () => {
    const rel = releaseEnv({ probe: async () => ({ status: 200, robots: "", body: "" }) });
    const { error } = await runAdw(
      "lp_content",
      lpContent,
      () => ({ content_editor_prod: editor(), prod_qa: qa(true) }),
      { rel },
    );
    expect(String(error)).toContain("noindex");
  });
});
