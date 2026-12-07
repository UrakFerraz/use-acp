import type { AdwId } from "../adw-catalog.ts";
import { capture } from "../changes.ts";
import { devServers } from "../dev-servers.ts";
import { rev } from "../git.ts";
import { procMemory } from "../memory-guard.ts";
import { runQuality, runTests } from "../quality.ts";
import type { Run } from "../runner.ts";
import { build } from "./build.ts";
import { buildReview } from "./build-review.ts";
import { buildTest } from "./build-test.ts";
import { document } from "./document.ts";
import { dsComponent } from "./ds-component.ts";
import { dsLanding } from "./ds-landing.ts";
import { helloWorld } from "./hello-world.ts";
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
