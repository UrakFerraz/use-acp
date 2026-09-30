import { PlanOutput } from "../data-types.ts";
import { artifactsExist, filesNonEmpty } from "../gates.ts";
import { request } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/** ADW Plan -- turn a request into a spec the builder can implement. No commit. */
export const plan: AdwFn = async (env, input) => {
  await request(env, input);
  await env.run.phase(
    {
      name: "plan",
      kind: "agent",
      owner: "planner",
      description: "Turn the request into an implementable plan",
    },
    (ph) =>
      ph.call({ output: PlanOutput, prompt: input.prompt, gates: [artifactsExist, filesNonEmpty] }),
  );
  return { accepted: true };
};
