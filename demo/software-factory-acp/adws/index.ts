import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { AdwId } from "../adw-catalog.ts";
import { capture } from "../changes.ts";
import { deployerFromEnv } from "../deployer-client.ts";
import { devServers } from "../dev-servers.ts";
import { rev } from "../git.ts";
import { procMemory } from "../memory-guard.ts";
import { runQuality, runTests } from "../quality.ts";
import type { Run } from "../runner.ts";
import { strapiMcp } from "../strapi-content.ts";
import { build } from "./build.ts";
import { buildReview } from "./build-review.ts";
import { buildTest } from "./build-test.ts";
import { document } from "./document.ts";
import { dsComponent } from "./ds-component.ts";
import { dsLanding } from "./ds-landing.ts";
import { helloWorld } from "./hello-world.ts";
import { lpChange } from "./lp-change.ts";
import { lpContent } from "./lp-content.ts";
import { lpDeps } from "./lp-deps.ts";
import { lpRelease, type ReleaseEnv } from "./lp-release.ts";
import { lpRevert } from "./lp-revert.ts";
import { plan } from "./plan.ts";
import { planBuild } from "./plan-build.ts";
import { planBuildTest } from "./plan-build-test.ts";
import { planBuildTestQuality } from "./plan-build-test-quality.ts";
import { prompt } from "./prompt.ts";
import { quality } from "./quality.ts";
import { scout } from "./scout.ts";
import { simpleSdlc } from "./simple-sdlc.ts";
import type { AdwEnv, AdwFn } from "./types.ts";

export type { AdwEnv, AdwFn, AdwInput, AdwResult } from "./types.ts";

/** Every ADW's function, keyed by adw-catalog.ts's AdwId -- what index.ts's prompt() dispatches through. */
export const ADW_FUNCTIONS: Record<AdwId, AdwFn> = {
  prompt,
  scout,
  plan,
  build,
  build_review: buildReview,
  build_test: buildTest,
  document,
  plan_build: planBuild,
  plan_build_test: planBuildTest,
  plan_build_test_quality: planBuildTestQuality,
  quality,
  simple_sdlc: simpleSdlc,
  ds_component: dsComponent,
  ds_landing: dsLanding,
  hello_world: helloWorld,
  lp_release: lpRelease,
  lp_revert: lpRevert,
  lp_content: lpContent,
  lp_change: lpChange,
  lp_deps: lpDeps,
};

/** The real environment an ADW runs in: the workspace's own suite and git history. */
export function adwEnv(run: Run): AdwEnv {
  return {
    run,
    quality: {
      runTests: () => runTests(run.qualityContext()),
      runQuality: () => runQuality(run.qualityContext()),
    },
    changes: { capture: (params) => capture(run.git, run.contextHandoffDir, params) },
    site: devServers(run.workspace, run.git),
    release: releaseEnv(),
    memory: procMemory,
    git: {
      rev: async (ref) => {
        const sha = await rev(run.git, ref);
        if (!sha) throw new Error(`git: ${ref} does not resolve to a commit`);
        return sha;
      },
    },
  };
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/** lp_release's world, from the factory's environment (aos-app's, on the server). */
export function releaseEnv(env: Record<string, string | undefined> = process.env): ReleaseEnv {
  return {
    deployer: deployerFromEnv(env),
    remote: env.LAUNCHPAD_REMOTE || "origin",
    siteUrl: env.LAUNCHPAD_PROD_URL || "https://lp.newnext.tech",
    cmsUrl: env.LAUNCHPAD_PROD_CMS_URL || "https://cms.newnext.tech",
    probe: async (url) => {
      try {
        const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(60_000) });
        const body = (await res.text()).slice(0, 20_000);
        return { status: res.status, robots: res.headers.get("x-robots-tag") ?? "", body };
      } catch {
        return { status: 0, robots: "", body: "" };
      }
    },
    imageWaitMs: 30 * 60_000,
    imagePollMs: 30_000,
    smokeWaitMs: 2 * 60_000,
    env,
    sleep,
    uploadMedia: async (path) => {
      const base = (env.LAUNCHPAD_PROD_STRAPI_URL || "http://lp-strapi:1337").replace(/\/$/, "");
      const form = new FormData();
      form.append("files", new Blob([readFileSync(path)]), basename(path));
      const res = await fetch(`${base}/upload`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN ?? ""}` },
        body: form,
        signal: AbortSignal.timeout(120_000),
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(
          `uploading ${basename(path)} to production's media library: ${res.status} ${text.slice(0, 300)}${res.status === 403 ? " (the FACTORY token needs the Media Library permissions)" : ""}`,
        );
      }
      const [file] = JSON.parse(text) as Array<{ id: number; name: string; url: string }>;
      if (!file) throw new Error(`uploading ${basename(path)}: Strapi returned no file`);
      return { id: file.id, name: file.name, url: file.url };
    },
    contentMcp: () =>
      strapiMcp(
        `${(env.LAUNCHPAD_PROD_STRAPI_URL || "http://lp-strapi:1337").replace(/\/$/, "")}/mcp`,
        env.LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN ?? "",
      ),
  };
}
