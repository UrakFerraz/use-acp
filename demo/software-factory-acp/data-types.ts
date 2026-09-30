import type { Usage } from "@agentclientprotocol/sdk";
import { z } from "zod";
import type { FactoryUsageBreakdown } from "../../backend/src/contract.ts";
import type { PhaseKind } from "./adw-catalog.ts";

/**
 * Concrete data types for the ADWs (upstream's data_types.py).
 *
 * Every agent call declares a concrete output type -- an EnvelopeBase extension -- that its
 * final JSON response is parsed against. No untyped handoffs. Defaults are set here rather than
 * left to callers, so an agent that under-reports a field degrades (empty summary, no
 * artifacts) instead of failing to parse.
 */

// ── Envelopes (agent output types) ──────────────────────────────────────────────

export const EnvelopeBase = z.object({
  status: z.enum(["success", "fail"]),
  summary: z.string().default(""),
  artifacts: z.array(z.string()).default([]),
  notes_for_next_agent: z.string().default(""),
});

/** An output type: the schema a reply is parsed against, and the name the trace records. */
export interface OutputType<S extends z.ZodObject = z.ZodObject> {
  name: string;
  schema: S;
}

function output<S extends z.ZodObject>(name: string, schema: S): OutputType<S> {
  return { name, schema };
}

export const GenericOutput = output("GenericOutput", EnvelopeBase);

/**
 * Subject for committing the PLAN -- the spec file the planner wrote, not the implementation it
 * describes. Each agent's commit_message covers its own work product.
 */
export const PlanOutput = output(
  "PlanOutput",
  EnvelopeBase.extend({ commit_message: z.string().default("") }),
);

export const BuildOutput = output(
  "BuildOutput",
  EnvelopeBase.extend({
    changed_files: z.array(z.string()).default([]),
    commit_message: z.string().default(""),
  }),
);

export const ScoutOutput = output(
  "ScoutOutput",
  EnvelopeBase.extend({
    findings: z.array(z.object({ file: z.string(), note: z.string().default("") })).default([]),
  }),
);

/** Confirmation that what was built is what was asked for -- not a test run. */
export const ReviewOutput = output(
  "ReviewOutput",
  EnvelopeBase.extend({
    approved: z.boolean().default(false),
    findings: z
      .array(
        z.object({
          /** the ask, in the requester's words */
          requirement: z.string(),
          met: z.boolean(),
          /** where it lives, or what is missing */
          evidence: z.string().default(""),
        }),
      )
      .default([]),
    /** what must change before approval */
    blocking: z.array(z.string()).default([]),
  }),
);

/** Where the write-up of a completed change landed. */
export const DocumentOutput = output(
  "DocumentOutput",
  EnvelopeBase.extend({
    document_path: z.string().default(""),
    documented_files: z.array(z.string()).default([]),
    commit_message: z.string().default(""),
  }),
);

/** A captured change shaped as an envelope, so the documenter is handed it directly. */
export const ChangesOutput = output(
  "ChangesOutput",
  EnvelopeBase.extend({
    base: z.string().default(""),
    changed_files: z.array(z.string()).default([]),
    insertions: z.number().default(0),
    deletions: z.number().default(0),
    stat: z.string().default(""),
    diff_path: z.string().default(""),
  }),
);

/**
 * A deterministic result shaped as an envelope, so a failing lint or test run flows back into
 * the builder through exactly the same door an agent's report would.
 */
export const VerifyOutput = output(
  "VerifyOutput",
  EnvelopeBase.extend({
    passed: z.boolean().default(false),
    failures: z.array(z.string()).default([]),
  }),
);

export type Envelope = z.infer<typeof EnvelopeBase>;
export type Plan = z.infer<typeof PlanOutput.schema>;
export type Build = z.infer<typeof BuildOutput.schema>;
export type Scout = z.infer<typeof ScoutOutput.schema>;
export type Review = z.infer<typeof ReviewOutput.schema>;
export type Document = z.infer<typeof DocumentOutput.schema>;
export type Changes = z.infer<typeof ChangesOutput.schema>;
export type Verify = z.infer<typeof VerifyOutput.schema>;

/** Top-level field names of an output type, for the JSON-fix correction prompt. */
export function fieldNames(type: OutputType): string[] {
  return Object.keys(type.schema.shape);
}

// ── Phases ──────────────────────────────────────────────────────────────────────

/** Everything run.phase() needs. Passed as one object, never loose params. */
export interface PhaseParams {
  /** short id, unique within the run: "plan", "build", "test_2" */
  name: string;
  kind: PhaseKind;
  /** the engineer's name, "git", "quality", or an agent name from the config */
  owner: string;
  /** REQUIRED: what this phase does and why -- the one sentence the trace and the UI show */
  description: string;
  /** agent phases: gate-failure retries in the same session */
  retries?: number;
}

/**
 * A phase name identifies; a description explains. An empty description, or one that only says
 * the name back ("commit_plan: Commit plan"), is rejected before the phase opens -- not after a
 * run is already in the trace.
 */
export function checkPhaseParams(params: PhaseParams): PhaseParams {
  const text = params.description.split(/\s+/).filter(Boolean).join(" ");
  if (!text) {
    throw new Error(
      `phase "${params.name}": description is required -- one sentence on what this phase does and why.`,
    );
  }
  const echo =
    text.replace(/\.+$/, "").toLowerCase() === params.name.replaceAll("_", " ").toLowerCase();
  if (echo) {
    throw new Error(
      `phase "${params.name}": description "${text}" only restates the phase name -- say what it does and why instead.`,
    );
  }
  return { ...params, description: text, retries: params.retries ?? 0 };
}

// ── Usage ───────────────────────────────────────────────────────────────────────

/**
 * Tokens and the dollars they cost, summed over a call (upstream's UsageBreakdown). ACP reports
 * tokens per prompt turn in `PromptResponse.usage` and cost only as a running session total in
 * `usage_update`, so a turn's cost is the difference across it and per-component costs stay 0.
 */
export class UsageBreakdown implements FactoryUsageBreakdown {
  input_tokens = 0;
  output_tokens = 0;
  cache_read_tokens = 0;
  cache_write_tokens = 0;
  /** Thinking tokens: the thinking share of output, never added on top of it */
  reasoning_tokens = 0;
  total_tokens = 0;
  total_cost = 0;

  /** Folds in one ACP prompt turn. Either side may be missing: opencode reports no usage. */
  addTurn(usage: Usage | null | undefined, cost: number): void {
    if (usage) {
      this.input_tokens += usage.inputTokens ?? 0;
      this.output_tokens += usage.outputTokens ?? 0;
      this.cache_read_tokens += usage.cachedReadTokens ?? 0;
      this.cache_write_tokens += usage.cachedWriteTokens ?? 0;
      this.reasoning_tokens += usage.thoughtTokens ?? 0;
      this.total_tokens += usage.totalTokens ?? 0;
    }
    if (Number.isFinite(cost) && cost > 0) this.total_cost += cost;
  }

  toJSON(): FactoryUsageBreakdown {
    return {
      input_tokens: this.input_tokens,
      output_tokens: this.output_tokens,
      cache_read_tokens: this.cache_read_tokens,
      cache_write_tokens: this.cache_write_tokens,
      reasoning_tokens: this.reasoning_tokens,
      total_tokens: this.total_tokens,
      total_cost: this.total_cost,
    };
  }
}
