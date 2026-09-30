import { record, request } from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/** ADW Quality -- run the deterministic quality blocks. No agents. */
export const quality: AdwFn = async (env, input) => {
  await request(env, input, {}, "Capture why quality verification was requested");
  await env.run.phase(
    {
      name: "quality",
      kind: "code",
      owner: "quality",
      description: "Run the deterministic quality blocks",
    },
    async (ph) => {
      const result = await env.quality.runQuality();
      record(ph, result);
      if (!result.passed) throw new Error(`quality failed: ${result.failures.join("; ")}`);
    },
  );
  return { accepted: true };
};
