import { scoutStep } from "./steps.ts";
import type { AdwFn } from "./types.ts";

/** Find and report where things live in the codebase. Changes nothing. */
export const scout: AdwFn = async (run, userPrompt) => {
  await scoutStep(run, userPrompt);
  return { accepted: true };
};
