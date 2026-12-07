import { DS_MAX_QA, DS_MAX_REVIEWS, MAX_FIX_LOOPS } from "../adw-catalog.ts";
import {
  type Build,
  BuildOutput,
  CommitMessageOutput,
  ComponentPlanOutput,
  type Qa,
  QaOutput,
  type Review,
  ReviewOutput,
} from "../data-types.ts";
import { componentDocumented, qaConsistent, reuseConsidered } from "../design-system-gates.ts";
import type { DevServers, Probe } from "../dev-servers.ts";
import { BlockedError } from "../errors.ts";
import {
  artifactsExist,
  diffMatchesClaims,
  filesNonEmpty,
  type Gate,
  verdictConsistent,
} from "../gates.ts";
import { lowMemoryMessage } from "../memory-guard.ts";
import { PermissionBreach } from "../permissions.ts";
import { asEnvelope, type QualityResult } from "../quality.ts";
import { CancelledError, type PhaseHandle } from "../runner.ts";
import { commit, record, request } from "./helpers.ts";
import type { AdwEnv, AdwFn } from "./types.ts";

const WORKFLOW = { workflow: "component" };

/** The dev servers a design-system ADW checks its work in; adwEnv() always provides them. */
export function siteOf(env: AdwEnv): DevServers {
  if (!env.site) throw new Error("this ADW needs the workspace's dev servers (env.site)");
  return env.site;
}

/**
 * Phase 2 of the design-system ADWs: the site QA will open must answer before any agent spends
 * tokens. Returns the generated Strapi files that were already dirty, which the run must never
 * commit as its own.
 */
export function preflight(
  env: AdwEnv,
  site: DevServers,
  needs: { strapi: boolean },
): Promise<string[]> {
  return env.run.phase(
    {
      name: "preflight",
      kind: "code",
      owner: "quality",
      description: "Check that the workspace's dev servers answer, before any agent spends tokens",
    },
    async (ph) => {
      const low = env.memory ? lowMemoryMessage(env.memory) : undefined;
      if (low) throw new BlockedError(low);
      // The page QA opens, which the locale proxy leaves alone; Strapi's own health check
      const next = await site.waitFor(`${site.next}/design-system`);
      const strapi = needs.strapi
        ? await site.waitFor(`${site.strapi}/_health`)
        : (await site.reachable(`${site.strapi}/_health`))
          ? "answers"
          : "down";
      ph.log({ next: `${site.next}: ${next}`, strapi: `${site.strapi}: ${strapi}` });
      if (next !== "answers") throw new BlockedError(notAnswering("the site", site.next, next));
      if (needs.strapi && strapi !== "answers") {
        throw new BlockedError(notAnswering("Strapi", site.strapi, strapi));
      }
      const dirty = await site.settle();
      ph.phase.summary = `site answers · Strapi ${strapi === "answers" ? "answers" : "down"}`;
      return dirty;
    },
  );
}

function notAnswering(what: string, url: string, probe: Probe): string {
  return probe === "down"
    ? `${what} isn't running at ${url}: run \`yarn dev\` in the workspace, then retry`
    : `${what} at ${url} accepts connections but never answered: look at the dev server's terminal for a compile error or a hang, then retry`;
}

/**
 * Waits for the dev servers to catch up with what the last agent wrote, and records the files
 * Strapi regenerated as the run's own (unless they were dirty before the run began).
 */
export async function settle(
  env: AdwEnv,
  site: DevServers,
  ph: PhaseHandle,
  alreadyDirty: string[],
): Promise<void> {
  const regenerated = (await site.settle()).filter((path) => !alreadyDirty.includes(path));
  if (regenerated.length === 0) return;
  env.run.recordTouched(regenerated);
  ph.log({ regenerated: regenerated.join(", ") });
}

/** The steps a design-system ADW repeats: checks, builder fixes, reviews. */
export interface DsSteps {
  /** Waits for the dev servers to catch up, then runs the workspace's checks */
  verify(name: string, description: string): Promise<QualityResult>;
  /** The builder repairs what `previous` reports */
  fix(name: string, description: string, previous: object): Promise<Build>;
}

export function dsSteps(
  env: AdwEnv,
  site: DevServers,
  alreadyDirty: string[],
  input: { prompt: string },
  vars: Record<string, string>,
  builderGates: Gate[],
): DsSteps {
  const { run } = env;
  return {
    verify: (name, description) =>
      run.phase({ name, kind: "code", owner: "quality", description }, async (ph) => {
        await settle(env, site, ph, alreadyDirty);
        const result = await env.quality.runQuality();
        record(ph, result);
        return result;
      }),
    fix: (name, description, previous) =>
      run.phase({ name, kind: "agent", owner: "ds_builder", retries: 1, description }, (ph) =>
        ph.call({ output: BuildOutput, prompt: input.prompt, previous, vars, gates: builderGates }),
      ),
  };
}

/** verify_i / fix_i until the checks pass or the fixes run out. */
export async function checksWithFixes(
  steps: DsSteps,
  build: Build,
): Promise<{ checks: QualityResult; build: Build }> {
  let checks: QualityResult | undefined;
  let current = build;
  for (let i = 1; i <= MAX_FIX_LOOPS; i++) {
    checks = await steps.verify(`verify_${i}`, "Typecheck, format and the Strapi schema check");
    if (checks.passed || i === MAX_FIX_LOOPS) break;
    current = await steps.fix(
      `fix_${i}`,
      "Repair what the checks reported, from their verbatim output",
      asEnvelope(checks, "verification"),
    );
  }
  return { checks: checks as QualityResult, build: current };
}

/**
 * review_i / revise_i until the reviewer approves or the revisions run out; then, when a
 * revision changed code after the checks last passed, `reverify`.
 */
export async function reviewWithRevisions(
  env: AdwEnv,
  steps: DsSteps,
  input: { prompt: string },
  vars: Record<string, string>,
  build: Build,
  description: string,
): Promise<{ accepted: false; reason: string } | { accepted: true; build: Build }> {
  let review: Review | undefined;
  let current = build;
  let revised = false;
  for (let i = 1; i <= DS_MAX_REVIEWS; i++) {
    const built = current;
    review = await env.run.phase(
      { name: `review_${i}`, kind: "agent", owner: "ds_reviewer", description },
      (ph) =>
        ph.call({
          output: ReviewOutput,
          prompt: input.prompt,
          previous: built,
          vars,
          gates: [artifactsExist, verdictConsistent],
        }),
    );
    if (review.approved || i === DS_MAX_REVIEWS) break;
    current = await steps.fix(`revise_${i}`, "Close the reviewer's blocking findings", review);
    revised = true;
  }
  if (!review?.approved) {
    return { accepted: false, reason: "the reviewer still had blocking findings" };
  }
  if (revised) {
    const checks = await steps.verify(
      "reverify",
      "Re-run the checks: the revision changed code after them",
    );
    if (!checks.passed) return { accepted: false, reason: "the checks failed after the revision" };
  }
  return { accepted: true, build: current };
}

/** The files the run will commit, as the committer is told: everything an agent touched. */
export function committedFiles(env: AdwEnv): string[] {
  const dataDir = env.run.cfg.defaults.data_dir;
  return env.run.touchedPaths.filter((path) => !path.startsWith(dataDir));
}

/** How long the committer may take to answer before the run commits under its own message. */
export const COMMITTER_TIMEOUT_MS = 5 * 60_000;

/**
 * Asks the committer for the message, then commits every touched path under it. The work is
 * verified by now, so a committer that hangs or fails never costs it: the run falls back to its
 * own message. Only a cancel, an abort or a permission breach still end the run.
 */
export async function commitWithMessage(
  env: AdwEnv,
  input: { prompt: string },
  summary: string,
): Promise<void> {
  const { run } = env;
  const files = committedFiles(env);
  const message = await run.phase(
    {
      name: "commit_message",
      kind: "agent",
      owner: "committer",
      retries: 1,
      description: "Write the commit message for the verified work, in the repository's own style",
    },
    async (ph) => {
      try {
        return await ph.call({
          output: CommitMessageOutput,
          prompt: input.prompt,
          timeoutMs: COMMITTER_TIMEOUT_MS,
          previous: {
            status: "success",
            summary,
            changed_files: files,
            notes_for_next_agent:
              "changed_files are exactly the files the commit will hold. Read their diff with `git diff HEAD -- <file>` (and new files in full); describe nothing else.",
          },
        });
      } catch (error) {
        if (
          error instanceof CancelledError ||
          error instanceof PermissionBreach ||
          run.signal?.aborted
        ) {
          throw error;
        }
        const commit_message = `sssf(${run.adwId}): ${summary}`;
        ph.log({
          fallback: `the committer failed (${error instanceof Error ? error.message : String(error)}); committing under the run's own message`,
        });
        ph.phase.summary = "committer failed: fallback message";
        return { status: "success" as const, summary, artifacts: [], commit_message };
      }
    },
  );
  await run.phase(
    {
      name: "commit",
      kind: "code",
      owner: "git",
      description: "Commit the reviewed and browser-checked work under the committer's message",
    },
    (ph) => commit(env, ph, message),
  );
}

/**
 * ADW ds_component -- one design-system component from a prompt and its attachments.
 *
 * Reuse first: the planner must name the existing components it weighed. The builder ships the
 * component with its doc, demo and (for a section) Strapi component and registry entry; the
 * workspace's own checks run with bounded fixes; a reviewer holds it to the design system; QA
 * opens its /design-system page in a browser at three widths, with one fix round. Only work
 * that passed all three is committed, once, under a message the committer writes.
 */
export const dsComponent: AdwFn = async (env, input) => {
  const { run } = env;
  const site = siteOf(env);
  await request(env, input, { attachments: run.attachments.length });
  const alreadyDirty = await preflight(env, site, { strapi: false });

  const plan = await run.phase(
    {
      name: "plan",
      kind: "agent",
      owner: "ds_planner",
      retries: 1,
      description: "Plan the component, after weighing what the design system already has",
    },
    (ph) =>
      ph.call({
        output: ComponentPlanOutput,
        prompt: input.prompt,
        vars: WORKFLOW,
        gates: [artifactsExist, filesNonEmpty, reuseConsidered],
      }),
  );
  const documented = componentDocumented(plan.component);
  const builderGates = [diffMatchesClaims, documented];

  let build: Build = await run.phase(
    {
      name: "build",
      kind: "agent",
      owner: "ds_builder",
      retries: 1,
      description: `Build ${plan.component} with its doc, demo and Strapi component`,
    },
    (ph) =>
      ph.call({
        output: BuildOutput,
        prompt: input.prompt,
        previous: plan,
        vars: WORKFLOW,
        gates: builderGates,
      }),
  );

  const steps = dsSteps(env, site, alreadyDirty, input, WORKFLOW, builderGates);
  const verified = await checksWithFixes(steps, build);
  if (!verified.checks.passed) {
    return {
      accepted: false,
      reason: `the checks still failed after ${MAX_FIX_LOOPS - 1} fix(es)`,
    };
  }
  const reviewed = await reviewWithRevisions(
    env,
    steps,
    input,
    WORKFLOW,
    verified.build,
    "Hold the component to the request, the plan and the design system",
  );
  if (!reviewed.accepted) return reviewed;
  build = reviewed.build;

  const urls = `- ${site.next}/design-system/${plan.component}`;
  let qa: Qa | undefined;
  for (let i = 1; i <= DS_MAX_QA; i++) {
    const built = build;
    qa = await run.phase(
      {
        name: `qa_${i}`,
        kind: "agent",
        owner: "ds_qa",
        retries: 1,
        description: `Open ${plan.component}'s page in a browser at three widths`,
      },
      (ph) =>
        ph.call({
          output: QaOutput,
          prompt: input.prompt,
          previous: built,
          vars: { ...WORKFLOW, urls },
          gates: [qaConsistent],
        }),
    );
    if (qa.passed || i === DS_MAX_QA) break;
    build = await steps.fix("fix_qa", "Fix what the browser check found", qa);
    const checks = await steps.verify("verify_qa", "Re-run the checks after the browser fix");
    if (!checks.passed) return { accepted: false, reason: "the checks failed after the QA fix" };
  }
  if (!qa?.passed) {
    return { accepted: false, reason: "the browser check still found blocking problems" };
  }

  await commitWithMessage(env, input, `${plan.mode} ${plan.component}: ${build.summary}`);
  return { accepted: true };
};
