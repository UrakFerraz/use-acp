import { buildStep, commitMessage, commitStep } from "./steps.ts";
import type { AdwFn } from "./types.ts";

/** Implements an existing plan exactly as written. */
export const build: AdwFn = async (run, userPrompt) => {
  const envelope = await buildStep(run, userPrompt);
  await commitStep(run, "commit_build", commitMessage(run.adwId, envelope));
  return { accepted: true };
};
