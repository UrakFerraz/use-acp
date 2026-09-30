import { ScoutOutput } from "../data-types.ts";
import { artifactsExist } from "../gates.ts";
import { request } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/** ADW Scout -- find and report where things live; change nothing. */
export const scout: AdwFn = async (env, input) => {
  await request(env, input);
  await env.run.phase(
    {
      name: "scout",
      kind: "agent",
      owner: "scout",
      description: "Find and report where things live -- change nothing",
    },
    (ph) => ph.call({ output: ScoutOutput, prompt: input.prompt, gates: [artifactsExist] }),
  );
  return { accepted: true };
};
