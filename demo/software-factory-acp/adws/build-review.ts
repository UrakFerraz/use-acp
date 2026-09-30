import { BUILD_REVIEW_MAX_REVISIONS } from "../adw-catalog.ts";
import { type Build, BuildOutput, type Review, ReviewOutput } from "../data-types.ts";
import { artifactsExist, diffMatchesClaims, verdictConsistent } from "../gates.ts";
import { request } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/**
 * ADW Build Review -- implement, then a reviewer rules on every requirement against the code on
 * disk; blocking findings flow back to the builder, a bounded number of times.
 */
export const buildReview: AdwFn = async (env, input) => {
  const { run } = env;
  await request(env, input);

  let previous: Build | Review = await run.phase(
    { name: "build", kind: "agent", owner: "builder", description: "Implement the request" },
    (ph) => ph.call({ output: BuildOutput, prompt: input.prompt, gates: [diffMatchesClaims] }),
  );

  let review: Review | undefined;
  for (let i = 1; i <= BUILD_REVIEW_MAX_REVISIONS; i++) {
    const current: Build | Review = previous;
    const verdict: Review = await run.phase(
      {
        name: `review_${i}`,
        kind: "agent",
        owner: "reviewer",
        description: "Rule on every requirement in the spec, against the code on disk",
      },
      (ph) =>
        ph.call({
          output: ReviewOutput,
          prompt: input.prompt,
          previous: current,
          gates: [artifactsExist, verdictConsistent],
        }),
    );
    review = verdict;
    if (verdict.approved || i === BUILD_REVIEW_MAX_REVISIONS) break;
    const revised: Build = await run.phase(
      {
        name: `revise_${i}`,
        kind: "agent",
        owner: "builder",
        retries: 1,
        description: "Close every blocking finding the reviewer named",
      },
      (ph) =>
        ph.call({
          output: BuildOutput,
          prompt: input.prompt,
          previous: verdict,
          gates: [diffMatchesClaims],
        }),
    );
    previous = revised;
  }

  return {
    accepted: review?.approved === true,
    reason: `the reviewer never approved after ${BUILD_REVIEW_MAX_REVISIONS} revision(s)`,
  };
};
