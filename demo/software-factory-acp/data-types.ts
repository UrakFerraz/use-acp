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

// ── Design-system ADWs (ds_component, ds_landing) ───────────────────────────────

/** An existing component the planner considered, and why it was (or wasn't) enough. */
const ReuseDecision = z.object({
  /** the catalog slug (next/components/site/catalog.ts) */
  component: z.string(),
  used: z.boolean().default(false),
  reason: z.string().default(""),
});

/** The plan for one design-system component: what it is, and what was checked before it. */
export const ComponentPlanOutput = output(
  "ComponentPlanOutput",
  PlanOutput.schema.extend({
    /**
     * build: the component is designed and can be built · unclear: the request names no
     * component, or isn't asking for one at all
     */
    verdict: z.enum(["build", "unclear"]).default("build"),
    /** for `unclear`: the one question whose answer would make the request plannable */
    question: z.string().default(""),
    /** create: a new component · adopt: docs/Strapi/registry for one that exists */
    mode: z.enum(["create", "adopt"]).default("create"),
    /** kebab-case, the catalog slug and file name; empty only for an `unclear` plan */
    component: z
      .string()
      .regex(/^([a-z0-9]+(?:-[a-z0-9]+)*)?$/, "component is kebab-case")
      .default(""),
    kind: z.enum(["section", "primitive"]).default("section"),
    /** the design guide's pattern the component follows ("Feature", "Split") */
    pattern: z.string().default(""),
    /** props, Strapi fields, the primitives it is built from, layout at each breakpoint */
    spec: z.string().default(""),
    /** surface, layout, imagery and motion, in the guide's terms */
    art_direction: z.string().default(""),
    /**
     * For `adopt` of a page-only catalog entry (`novidades-hero`): its slug. Empty when the
     * component exists but only lacks its doc, Strapi component and registry entry.
     */
    adopt_from: z.string().default(""),
    /** every existing component considered, used or not */
    reuse: z.array(ReuseDecision).default([]),
    /** the files the builder will create or change */
    files: z.array(z.string()).default([]),
    /** the Strapi component uids it adds, e.g. site-sections.quote-band */
    strapi_uids: z.array(z.string()).default([]),
    /** the page QA opens, e.g. http://localhost:3000/design-system/<slug> */
    qa_url: z.string().default(""),
  }),
);

/** lp_change's plan: one fix, layout adjustment or feature in launchpad. */
export const ChangePlanOutput = output(
  "ChangePlanOutput",
  PlanOutput.schema.extend({
    /** build: the change is understood · unclear: the request does not say what to change */
    verdict: z.enum(["build", "unclear"]).default("build"),
    question: z.string().default(""),
    kind: z.enum(["fix", "layout", "feature"]).default("fix"),
    /** kebab-case name of the change: the spec's file name */
    slug: z
      .string()
      .regex(/^([a-z0-9]+(?:-[a-z0-9]+)*)?$/, "slug is kebab-case")
      .default(""),
    /** what the builder changes and how, without needing to ask */
    spec: z.string().default(""),
    /** the files the builder will create or change */
    files: z.array(z.string()).default([]),
    /** the dev-server pages that show the change, which QA opens */
    qa_urls: z.array(z.string()).default([]),
    /**
     * the qa_urls that must answer 404 once the change is built: a not-found page that is the
     * change itself. QA expects the browser to log their 404, and the factory checks the status
     */
    expect_404: z.array(z.string()).default([]),
  }),
);

/**
 * lp_content's report: the fields to change in production's Strapi (the factory makes the write,
 * see strapi-content.ts), and where the change shows.
 */
export const ContentEditOutput = output(
  "ContentEditOutput",
  EnvelopeBase.extend({
    /** one field per edit, by its path in the entry as get_<type> returns it */
    edits: z
      .array(
        z.object({
          type: z.string().min(1),
          /** empty for a single type */
          document_id: z.string().default(""),
          locale: z.string().min(1),
          path: z.string().min(1),
          /** text, a number, true/false, or an uploaded file's id */
          value: z.union([z.string(), z.number(), z.boolean()]),
          /** for people: "hero button: Know more → Learn more" */
          what: z.string().default(""),
        }),
      )
      .default([]),
    /** public URLs (https://lp...) where the change shows */
    pages: z.array(z.string()).default([]),
    /** media files uploaded or used */
    media: z.array(z.string()).default([]),
  }),
);

/** A component a landing page needs but the design system doesn't have yet. */
export const MissingComponent = z.object({
  name: z.string().min(1),
  purpose: z.string().default(""),
  /** where it would go: "after site-sections.hero" */
  placement: z.string().default(""),
  /** what the request or an attachment showed */
  evidence: z.string().default(""),
  suggested_props: z.string().default(""),
  suggested_strapi_fields: z.string().default(""),
  closest_existing: z.string().default(""),
  /**
   * The catalog slug of a page-only section that already does this (`novidades-hero`): it
   * needs adopting as a reusable section, not creating
   */
  adopt_from: z.string().default(""),
});

/**
 * One section of a landing, as the planner designed it from the workspace's design guide.
 *   registered: a section the registry already renders, used as it is
 *   adopt: a page-only section (`pageOnly` in the catalog) the run turns into a registered one
 *   new: a section the run builds, from the design system's primitives
 */
export const LandingSection = z.object({
  /** `site-sections.<name>`: the registered uid, or the one the run will register */
  uid: z.string().min(1),
  source: z.enum(["registered", "adopt", "new"]).default("registered"),
  /** for `adopt`: the page-only catalog slug it comes from (`novidades-hero`) */
  adopt_from: z.string().default(""),
  /** the design guide's pattern this section follows ("Hero", "Collection") */
  pattern: z.string().default(""),
  purpose: z.string().default(""),
  /** the copy and images it carries, under its Strapi field names */
  content: z.string().default(""),
  /** for `adopt` and `new`: props, Strapi fields, the primitives it is built from, layout */
  spec: z.string().default(""),
  /** surface, layout, imagery and motion, in the guide's terms */
  art_direction: z.string().default(""),
  /** the catalog components it is built from or shows (`swiper-carousel`, `ambient-card`) */
  uses: z.array(z.string()).default([]),
});

/** The plan for one landing page, designed from the workspace's design guide. */
export const LandingPlanOutput = output(
  "LandingPlanOutput",
  PlanOutput.schema.extend({
    /**
     * build: the page is designed and can be built, its missing sections in the same run ·
     * unclear: the request names no page, or isn't a page request at all
     */
    verdict: z.enum(["build", "unclear"]).default("build"),
    /** for `unclear`: the one question whose answer would make the request plannable */
    question: z.string().default(""),
    /**
     * An existing static site route this landing takes over (`novidades`): the slug is
     * then the same, and the page becomes the Strapi one
     */
    replaces: z.string().default(""),
    /** kebab-case: the URL, the Strapi api id and the single type name */
    slug: z
      .string()
      .regex(/^([a-z0-9]+(?:-[a-z0-9]+)*)?$/, "slug is kebab-case")
      .default(""),
    title: z.string().default(""),
    /** how the page follows the guide as a whole: anatomy, rhythm of surfaces, imagery */
    design_notes: z.string().default(""),
    /** the page, in order */
    sections: z.array(LandingSection).default([]),
    /**
     * What the page should have and no run can build: an image the media library lacks, a
     * figure the request didn't give. Never a section: a section is adopted or built.
     */
    missing_components: z.array(MissingComponent).default([]),
  }),
);

/** What the content editor wrote into Strapi through its MCP server. */
export const ContentOutput = output(
  "ContentOutput",
  EnvelopeBase.extend({
    /** the single type's api id (the landing slug) */
    single_type: z.string().default(""),
    document_id: z.string().default(""),
    /** must be "draft": the content step never publishes */
    content_status: z.enum(["draft", "published"]),
    sections_written: z.number().int().default(0),
    /** media library files used or uploaded */
    media: z.array(z.string()).default([]),
  }),
);

/** A browser check of what was built. */
export const QaOutput = output(
  "QaOutput",
  EnvelopeBase.extend({
    passed: z.boolean().default(false),
    checked_urls: z.array(z.string()).default([]),
    problems: z
      .array(
        z.object({
          where: z.string().default(""),
          problem: z.string(),
          severity: z.enum(["blocking", "minor"]).default("blocking"),
        }),
      )
      .default([]),
    /** screenshot files, under the run's context_handoff/qa/ */
    screenshots: z.array(z.string()).default([]),
    /** one per item of the design guide's QA checklist the run holds the work to, by its number */
    design_checks: z
      .array(
        z.object({
          item: z.number().int().positive(),
          passed: z.boolean(),
          note: z.string().default(""),
        }),
      )
      .default([]),
  }),
);

/** The subject (and optional body) for committing a run's verified work. */
export const CommitMessageOutput = output(
  "CommitMessageOutput",
  EnvelopeBase.extend({ commit_message: z.string().min(1) }),
);

export type Envelope = z.infer<typeof EnvelopeBase>;
export type Plan = z.infer<typeof PlanOutput.schema>;
export type Build = z.infer<typeof BuildOutput.schema>;
export type Scout = z.infer<typeof ScoutOutput.schema>;
export type Review = z.infer<typeof ReviewOutput.schema>;
export type Document = z.infer<typeof DocumentOutput.schema>;
export type Changes = z.infer<typeof ChangesOutput.schema>;
export type Verify = z.infer<typeof VerifyOutput.schema>;
export type ComponentPlan = z.infer<typeof ComponentPlanOutput.schema>;
export type ChangePlan = z.infer<typeof ChangePlanOutput.schema>;
export type ContentEdit = z.infer<typeof ContentEditOutput.schema>;
export type LandingPlan = z.infer<typeof LandingPlanOutput.schema>;
export type Missing = z.infer<typeof MissingComponent>;
export type LandingSectionPlan = z.infer<typeof LandingSection>;
export type Content = z.infer<typeof ContentOutput.schema>;
export type Qa = z.infer<typeof QaOutput.schema>;
export type CommitMessage = z.infer<typeof CommitMessageOutput.schema>;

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
