import { BuildOutput } from "../data-types.ts";
import { diffMatchesClaims } from "../gates.ts";
import { request } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/** ADW Build -- implement the request. No commit, no tests. */
export const build: AdwFn = async (env, input) => {
  await request(env, input);
  await env.run.phase(
    {
      name: "build",
      kind: "agent",
      owner: "builder",
      retries: 1,
      description: "Implement the request",
    },
    (ph) => ph.call({ output: BuildOutput, prompt: input.prompt, gates: [diffMatchesClaims] }),
  );
  return { accepted: true };
};
