import { z } from "zod";

/**
 * Every ADW phase agent replies with one of these JSON envelopes as its final message. The
 * base fields are shared by all of them, then each role's envelope adds what only it reports.
 * Defaults are set here rather than left to callers, because a phase should degrade gracefully
 * (empty summary, no artifacts) rather than fail to parse when an agent under-reports a field.
 */
export const EnvelopeBase = z.object({
  status: z.enum(["success", "fail"]),
  summary: z.string().default(""),
  artifacts: z.array(z.string()).default([]),
  notes_for_next_agent: z.string().default(""),
});

export const GenericOutput = EnvelopeBase;

export const PlanOutput = EnvelopeBase.extend({
  commit_message: z.string().optional(),
});

export const BuildOutput = EnvelopeBase.extend({
  changed_files: z.array(z.string()).default([]),
  commit_message: z.string().optional(),
});

export const ScoutOutput = EnvelopeBase.extend({
  findings: z.array(z.object({ file: z.string(), note: z.string().optional() })).default([]),
});

export const ReviewOutput = EnvelopeBase.extend({
  approved: z.boolean().default(false),
  findings: z
    .array(
      z.object({
        requirement: z.string(),
        met: z.boolean(),
        evidence: z.string().optional(),
      }),
    )
    .default([]),
  blocking: z.array(z.string()).default([]),
});

export const DocumentOutput = EnvelopeBase.extend({
  document_path: z.string().optional(),
  documented_files: z.array(z.string()).default([]),
  commit_message: z.string().optional(),
});

export const VerifyOutput = EnvelopeBase.extend({
  passed: z.boolean().default(false),
  failures: z.array(z.string()).default([]),
});

export const ChangesOutput = EnvelopeBase.extend({
  base: z.string().optional(),
  changed_files: z.array(z.string()).default([]),
  insertions: z.number().default(0),
  deletions: z.number().default(0),
  stat: z.string().optional(),
  diff_path: z.string().optional(),
});

export interface OutputSpec {
  name: string;
  schema: z.ZodType;
}

/** Named lookup of every envelope schema, for a caller that only has a role/kind string. */
export const OUTPUT: Record<
  "generic" | "plan" | "build" | "scout" | "review" | "document" | "verify" | "changes",
  OutputSpec
> = {
  generic: { name: "generic", schema: GenericOutput },
  plan: { name: "plan", schema: PlanOutput },
  build: { name: "build", schema: BuildOutput },
  scout: { name: "scout", schema: ScoutOutput },
  review: { name: "review", schema: ReviewOutput },
  document: { name: "document", schema: DocumentOutput },
  verify: { name: "verify", schema: VerifyOutput },
  changes: { name: "changes", schema: ChangesOutput },
};

/**
 * Top-level field names of an envelope schema, used to build a JSON-fix correction prompt that
 * tells the agent exactly which keys its reply must have.
 */
export function fieldNames(schema: z.ZodObject): string[] {
  return Object.keys(schema.shape);
}
