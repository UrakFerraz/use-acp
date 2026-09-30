import { MAX_FIX_LOOPS } from "../adw-catalog.ts";
import { BuildOutput } from "../data-types.ts";
import { diffMatchesClaims } from "../gates.ts";
import { asEnvelope, type QualityResult } from "../quality.ts";
import { record, request, TEST_DESCRIPTION } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/**
 * ADW Build Test -- implement, then verify; failures flow back into the builder.
 *
 * Testing is CODE: the suite's command is written down, so running it needs no judgement -- only
 * repairing it does. A failing suite does NOT fail its phase (the runner did its job, the code is
 * what failed); it fails the run, checked at the end, after the bounded fix loop.
 */
export const buildTest: AdwFn = async (env, input) => {
  const { run } = env;
  await request(env, input);
  await run.phase(
    { name: "build", kind: "agent", owner: "builder", description: "Implement the request" },
    (ph) => ph.call({ output: BuildOutput, prompt: input.prompt, gates: [diffMatchesClaims] }),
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
    await run.phase(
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
          gates: [diffMatchesClaims],
        }),
    );
  }

  return {
    accepted: test?.passed === true,
    reason: `the suite still failed after ${MAX_FIX_LOOPS} fix attempt(s)`,
  };
};
