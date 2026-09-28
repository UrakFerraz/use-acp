import type { AdwId } from "../adw-catalog.ts";
import { build } from "./build.ts";
import { plan } from "./plan.ts";
import { planBuild } from "./plan-build.ts";
import { planBuildTest } from "./plan-build-test.ts";
import { prompt } from "./prompt.ts";
import { scout } from "./scout.ts";
import { simpleSdlc } from "./simple-sdlc.ts";
import type { AdwFn } from "./types.ts";

export type { AdwFn, AdwResult } from "./types.ts";

/** Every ADW's function, keyed by adw-catalog.ts's AdwId — the registry `index.ts`'s prompt() dispatches through. */
export const ADW_FUNCTIONS: Record<AdwId, AdwFn> = {
  prompt,
  scout,
  plan,
  build,
  plan_build: planBuild,
  plan_build_test: planBuildTest,
  simple_sdlc: simpleSdlc,
};
