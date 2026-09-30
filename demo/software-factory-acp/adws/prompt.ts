import { GenericOutput } from "../data-types.ts";
import { request } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/** ADW Prompt -- the smallest ADW: one agent, one prompt, traced end to end. */
export const prompt: AdwFn = async (env, input) => {
  const agent = input.agent ?? "builder";
  await request(env, input);
  await env.run.phase(
    {
      name: "prompt",
      kind: "agent",
      owner: agent,
      description: `Send the request straight to ${agent} and parse its envelope`,
    },
    (ph) => ph.call({ output: GenericOutput, prompt: input.prompt }),
  );
  return { accepted: true };
};
