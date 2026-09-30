import { MAX_FIX_LOOPS } from "../adw-catalog.ts";
import { type Build, BuildOutput, PlanOutput } from "../data-types.ts";
import { artifactsExist, diffMatchesClaims, filesNonEmpty } from "../gates.ts";
import { asEnvelope, type QualityResult } from "../quality.ts";
import { commit, record, request } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/**
 * ADW Plan Build Test Quality -- plan, build, then lint/typecheck/build/test with bounded fixes;
 * whichever block failed becomes the builder's spec, verbatim. Commit only a clean run.
 */
export const planBuildTestQuality: AdwFn = async (env, input) => {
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
        gates: [diffMatchesClaims],
      }),
  );

  let quality: QualityResult | undefined;
  for (let i = 1; i <= MAX_FIX_LOOPS; i++) {
    quality = await run.phase(
      {
        name: `verify_${i}`,
        kind: "code",
        owner: "quality",
        description: "Lint, typecheck, and build before testing",
      },
      async (ph) => {
        const result = await env.quality.runQuality();
        record(ph, result);
        return result;
      },
    );
    // runQuality() already includes the test block, so one verdict covers both.
    if (quality.passed || i === MAX_FIX_LOOPS) break;
    const broken = quality;
    previous = await run.phase(
      {
        name: `fix_${i}`,
        kind: "agent",
        owner: "builder",
        retries: 1,
        description: "Resolve the reported verification failures",
      },
      (ph) =>
        ph.call({
          output: BuildOutput,
          prompt: input.prompt,
          previous: asEnvelope(broken, "verification"),
          gates: [diffMatchesClaims],
        }),
    );
  }

  const verified = quality?.passed === true;
  if (verified) {
    const built = previous;
    await run.phase(
      {
        name: "commit",
        kind: "code",
        owner: "git",
        description: "Commit the tested and quality-verified working tree",
      },
      (ph) => commit(env, ph, built),
    );
  }
  return {
    accepted: verified,
    reason: `verify/test never came back clean after ${MAX_FIX_LOOPS} fix attempt(s)`,
  };
};
