import { commitMessage, commitStep, planStep } from "./steps.ts";
import type { AdwFn } from "./types.ts";

/** Turns a request into a plan the builder can implement without asking questions. */
export const plan: AdwFn = async (run, userPrompt) => {
  const envelope = await planStep(run, userPrompt);
  await commitStep(run, "commit_plan", commitMessage(run.adwId, envelope));
  return { accepted: true };
};
