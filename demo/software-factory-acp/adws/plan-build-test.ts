import { buildStep, commitMessage, commitStep, fixStep, planStep, testStep } from "./steps.ts";
import type { AdwFn } from "./types.ts";

/** Bounded fix/retest loop shared by plan_build_test and simple_sdlc's build stage. */
export const MAX_FIX_LOOPS = 3;

/** Plans, builds, then runs the test suite with up to three fix/retest rounds. Commits only if green. */
export const planBuildTest: AdwFn = async (run, userPrompt) => {
  const planEnvelope = await planStep(run, userPrompt);
  await commitStep(run, "commit_plan", commitMessage(run.adwId, planEnvelope));

  let buildEnvelope = await buildStep(run, userPrompt, planEnvelope);

  let verify = await testStep(run, "test_1");
  let round = 0;
  while (!verify.passed && round < MAX_FIX_LOOPS) {
    round++;
    buildEnvelope = await fixStep(
      run,
      `fix_${round}`,
      `Fix the failing tests:\n${verify.failures.join("\n")}`,
      verify,
    );
    verify = await testStep(run, `test_${round + 1}`);
  }

  if (!verify.passed) {
    return { accepted: false, reason: `tests still failing after ${MAX_FIX_LOOPS} fix attempt(s)` };
  }

  await commitStep(run, "commit_build", commitMessage(run.adwId, buildEnvelope));
  return { accepted: true };
};
