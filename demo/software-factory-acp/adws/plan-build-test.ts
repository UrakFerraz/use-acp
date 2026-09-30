import { MAX_FIX_LOOPS } from "../adw-catalog.ts";
import { type Build, BuildOutput, PlanOutput } from "../data-types.ts";
import { artifactsExist, filesNonEmpty } from "../gates.ts";
import { asEnvelope, type QualityResult } from "../quality.ts";
import { commit, record, request, TEST_DESCRIPTION } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/**
 * ADW Plan Build Test -- plan, build, test with bounded fixes; only tested work is committed.
 * (Upstream gates the build and its fixes with artifacts_exist here, not diff_matches_claims;
 * kept as it is.)
 */
export const planBuildTest: AdwFn = async (env, input) => {
  const { run } = env;
  await request(env, input);
  const plan = await run.phase(
    {
      name: "plan",
      kind: "agent",
      owner: "planner",
      description: "Turn the request into an implementable plan",
    },
    (ph) =>
      ph.call({ output: PlanOutput, prompt: input.prompt, gates: [artifactsExist, filesNonEmpty] }),
  );
  let previous: Build = await run.phase(
    { name: "build", kind: "agent", owner: "builder", description: "Implement the plan exactly" },
    (ph) =>
      ph.call({
        output: BuildOutput,
        prompt: input.prompt,
        previous: plan,
        gates: [artifactsExist],
      }),
  );

  let test: QualityResult | undefined;
  for (let i = 1; i <= MAX_FIX_LOOPS; i++) {
    test = await run.phase(
      { name: `test_${i}`, kind: "code", owner: "quality", description: TEST_DESCRIPTION },
      async (ph) => {
        const result = await env.quality.runTests();
        record(ph, result);
        return result;
      },
    );
    if (test.passed) break;
    const failing = test;
    previous = await run.phase(
      {
        name: `fix_${i}`,
        kind: "agent",
        owner: "builder",
        retries: 1,
        description: "Repair what the suite reported, from its verbatim output",
      },
      (ph) =>
        ph.call({
          output: BuildOutput,
          prompt: input.prompt,
          previous: asEnvelope(failing, "tests"),
          gates: [artifactsExist],
        }),
    );
  }

  // Only tested work gets committed -- a red suite leaves the tree uncommitted.
  if (test?.passed) {
    const built = previous;
    await run.phase(
      {
        name: "commit",
        kind: "code",
        owner: "git",
        description: "Land the code only after the suite came back green",
      },
      (ph) => commit(env, ph, built),
    );
  }
  return {
    accepted: test?.passed === true,
    reason: `the suite still failed after ${MAX_FIX_LOOPS} fix attempt(s)`,
  };
};
