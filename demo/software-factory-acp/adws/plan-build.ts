import { buildStep, commitMessage, commitStep, planStep } from "./steps.ts";
import type { AdwFn } from "./types.ts";

/** Plans the change, then builds it. No tests, no review. Each step gets its own commit. */
export const planBuild: AdwFn = async (run, userPrompt) => {
  const planEnvelope = await planStep(run, userPrompt);
  await commitStep(run, "commit_plan", commitMessage(run.adwId, planEnvelope));

  const buildEnvelope = await buildStep(run, userPrompt, planEnvelope);
  await commitStep(run, "commit_build", commitMessage(run.adwId, buildEnvelope));

  return { accepted: true };
};
