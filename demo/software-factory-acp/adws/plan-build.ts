import { BuildOutput, PlanOutput } from "../data-types.ts";
import { artifactsExist, diffMatchesClaims, filesNonEmpty } from "../gates.ts";
import { commit, request } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/** ADW Plan Build -- plan, build the plan exactly, commit once. */
export const planBuild: AdwFn = async (env, input) => {
  const { run } = env;
  await request(env, input);
  const plan = await run.phase(
    {
      name: "plan",
      kind: "agent",
      owner: "planner",
      description: "Turn the request into an implementable plan",
    },
    (ph) =>
      ph.call({ output: PlanOutput, prompt: input.prompt, gates: [artifactsExist, filesNonEmpty] }),
  );
  const build = await run.phase(
    { name: "build", kind: "agent", owner: "builder", description: "Implement the plan exactly" },
    (ph) =>
      ph.call({
        output: BuildOutput,
        prompt: input.prompt,
        previous: plan,
        gates: [diffMatchesClaims],
      }),
  );
  await run.phase(
    {
      name: "commit",
      kind: "code",
      owner: "git",
      description: "Land the builder's changes, using the message it wrote",
    },
    (ph) => commit(env, ph, build),
  );
  return { accepted: true };
};
