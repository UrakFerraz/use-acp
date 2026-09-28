import { GenericOutput } from "../envelopes.ts";
import { kindForRole } from "./steps.ts";
import type { AdwFn } from "./types.ts";

/** Sends one message straight to a single agent role. No plan, no gates. */
export const prompt: AdwFn = async (run, userPrompt, opts) => {
  const role = opts.agent ?? "builder";
  await run.phase(
    {
      name: "prompt",
      kind: kindForRole(role),
      description: `Sends the request straight to ${role}, with no plan or gates`,
    },
    (ph) =>
      ph.call({
        role,
        purpose: "Answer the request directly",
        output: { name: "generic", schema: GenericOutput },
        prompt: userPrompt,
      }),
  );
  return { accepted: true };
};
