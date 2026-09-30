import { asEnvelope } from "../changes.ts";
import { DocumentOutput } from "../data-types.ts";
import { artifactsExist, filesNonEmpty } from "../gates.ts";
import { DOCUMENT_NOTES, logChanges, request } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/** ADW Document -- capture the diff against a base ref, then write it up for an engineer. */
export const document: AdwFn = async (env, input) => {
  const { run } = env;
  const base = input.base ?? "main";
  await request(env, input);

  const changes = await run.phase(
    {
      name: "changes",
      kind: "code",
      owner: "git",
      description: `Diff the working tree against ${base} -- the change to be written up`,
    },
    async (ph) => {
      const captured = await env.changes.capture({ base });
      logChanges(
        ph,
        captured,
        "documenting runs after a build. Build something first, or point --base at the ref the work should be measured from.",
      );
      return captured;
    },
  );

  await run.phase(
    {
      name: "document",
      kind: "agent",
      owner: "documenter",
      retries: 1,
      description: "Turn the captured diff into a write-up an engineer can read",
    },
    (ph) =>
      ph.call({
        output: DocumentOutput,
        prompt: input.prompt,
        previous: asEnvelope(changes, DOCUMENT_NOTES),
        gates: [artifactsExist, filesNonEmpty],
      }),
  );
  return { accepted: true };
};
