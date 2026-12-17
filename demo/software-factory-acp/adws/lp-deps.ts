import { BuildOutput } from "../data-types.ts";
import { diffMatchesClaims } from "../gates.ts";
import { RecoveryExhaustedError } from "../recovery.ts";
import {
  committedFiles,
  commitWithMessage,
  developUntilDone,
  dsSteps,
  preflight,
  siteOf,
} from "./ds-component.ts";
import { request } from "./helpers.ts";
import { leaveBranch, openBranch, pushWork, reviewNote } from "./lp-branch.ts";
import { waitImages } from "./lp-release.ts";
import type { AdwFn } from "./types.ts";

const WORKFLOW = { workflow: "deps" };

/**
 * ADW lp_deps -- a plugin or dependency update in launchpad, for review, or only a report.
 *
 * The card's aos/* branch -> preflight -> the update (yarn up in next/ or strapi/, in the scope
 * the request gives) -> checks with fixes -> review -> one commit -> push -> GitHub Actions builds
 * both images from the branch: the build of Next and Strapi, which never runs next to the dev
 * servers or the factory. A request for a report changes nothing and ends with it.
 *
 * The browser check happens at release (lp_release's qa_prod): the dev servers keep the modules
 * they loaded, so a check in dev would see the old versions.
 */
export const lpDeps: AdwFn = async (env, input) => {
  const { run } = env;
  const site = siteOf(env);
  await request(env, input);
  const work = await openBranch(env, input, { required: true });
  const alreadyDirty = await preflight(env, site, { strapi: false });
  const steps = dsSteps(env, site, alreadyDirty, input, WORKFLOW, [diffMatchesClaims]);

  let summary = "";
  let report: string[] = [];
  try {
    const done = await developUntilDone(env, steps, input, WORKFLOW, {
      reviewDescription:
        "Check the update stays in the request's scope and its breaking changes are handled",
      build: () =>
        run.phase(
          {
            name: "build",
            kind: "agent",
            owner: "ds_builder",
            retries: 1,
            description: "Update the dependencies in the request's scope, or report on them",
          },
          (ph) =>
            ph.call({
              output: BuildOutput,
              prompt: input.prompt,
              vars: WORKFLOW,
              gates: [diffMatchesClaims],
            }),
        ),
      after: async (built) => ({ build: built, result: undefined }),
    });
    summary = done.build.summary;
    report = done.build.artifacts;
  } catch (error) {
    if (error instanceof RecoveryExhaustedError) return { accepted: false, reason: error.message };
    throw error;
  }

  const branch = work as NonNullable<typeof work>;
  if (committedFiles(env).length === 0) {
    await leaveBranch(env, branch);
    return {
      accepted: true,
      note: `Nothing was updated: ${summary}${report.length ? ` Report: ${report.join(", ")}` : ""}`,
    };
  }
  await commitWithMessage(env, input, `deps: ${summary}`);
  const head = await pushWork(env, branch);
  if (env.release?.deployer) await waitImages(env, env.release, head);
  const built = env.release?.deployer
    ? " GitHub Actions built both images from it."
    : " GitHub Actions is building both images from it.";
  return {
    accepted: true,
    note: `${reviewNote(branch, head)}${built}`,
    outputs: { branch: branch.branch },
  };
};
