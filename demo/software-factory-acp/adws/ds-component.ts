import { rmSync } from "node:fs";
import { join } from "node:path";
import { DS_MAX_QA, DS_MAX_REVIEWS, MAX_FIX_LOOPS, QUALITY_OWNER } from "../adw-catalog.ts";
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
import {
  checklistItems,
  DesignGuideError,
  DesignGuideRules,
  loadDesignGuide,
} from "../design-guide.ts";
import {
  carouselRule,
  catalogItems,
  componentAsSection,
  componentDocumented,
  componentTarget,
  consoleClean,
  designChecklist,
  qaConsistent,
  reuseConsidered,
  sectionsWired,
} from "../design-system-gates.ts";
import type { DevServers, Probe } from "../dev-servers.ts";
import { BlockedError, RecoverableError } from "../errors.ts";
import {
  artifactsExist,
  diffMatchesClaims,
  filesNonEmpty,
  type Gate,
  verdictConsistent,
} from "../gates.ts";
import { lowMemoryMessage } from "../memory-guard.ts";
import { PermissionBreach } from "../permissions.ts";
import { copySpec, writeBrief } from "../planning.ts";
import { asEnvelope, type QualityResult } from "../quality.ts";
import { RecoveryExhaustedError, recover } from "../recovery.ts";
import { CancelledError, type PhaseHandle } from "../runner.ts";
import { commit, record, request } from "./helpers.ts";
import { openBranch, pushWork, reviewNote } from "./lp-branch.ts";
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
      // The project's design guide: missing or broken, every agent would design blind
      try {
        const guide = loadDesignGuide(env.run.cfg, env.run.workspace);
        if (guide) ph.log({ design_guide: guide.path });
      } catch (error) {
        if (error instanceof DesignGuideError) throw new BlockedError(error.message);
        throw error;
      }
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

/**
 * Stops the run when the planner's verdict is `unclear`, before anything is built. Spec copies
 * the planner made go too: nothing of work that won't exist stays. `what` finishes the sentence
 * "The request doesn't say which ...".
 */
export function stopIfUnclear(
  env: AdwEnv,
  ph: PhaseHandle,
  plan: { verdict: string; question: string; artifacts: string[] },
  what: string,
): void {
  if (plan.verdict !== "unclear") return;
  for (const artifact of plan.artifacts) {
    if (artifact.startsWith("specs/")) rmSync(join(env.run.workspace, artifact), { force: true });
  }
  ph.log({ verdict: "unclear", question: plan.question });
  throw new BlockedError(
    `The request doesn't say which ${what} to build, so nothing was built. ${plan.question} Answer it in a new request.`,
  );
}

/**
 * The routes whose page-only sections a run adopts (`app/(site)/novidades/_sections/…` →
 * `novidades`): adoption rewires those pages, so QA opens them too. Read before the builder
 * runs: adoption takes the page-only entries out of the catalog.
 */
export function adoptedFromRoutes(
  sections: { source?: string; adopt_from?: string }[],
  workspace: string,
): string[] {
  const items = new Map(catalogItems(workspace).map((item) => [item.slug, item]));
  const routes = new Set<string>();
  for (const section of sections) {
    if (section.source !== "adopt") continue;
    const file = items.get(section.adopt_from ?? "")?.file ?? "";
    const route = /^app\/\(site\)\/([^/]+)\/_sections\//.exec(file)?.[1];
    if (route) routes.add(route);
  }
  return [...routes];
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
  round = 0,
): Promise<{ checks: QualityResult; build: Build }> {
  let checks: QualityResult | undefined;
  let current = build;
  for (let i = 1; i <= MAX_FIX_LOOPS; i++) {
    checks = await steps.verify(
      tagged(`verify_${i}`, round),
      "Typecheck, format and the Strapi schema check",
    );
    if (checks.passed || i === MAX_FIX_LOOPS) break;
    current = await steps.fix(
      tagged(`fix_${i}`, round),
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
  round = 0,
): Promise<{ accepted: false; reason: string } | { accepted: true; build: Build }> {
  let review: Review | undefined;
  let current = build;
  let revised = false;
  for (let i = 1; i <= DS_MAX_REVIEWS; i++) {
    const built = current;
    review = await env.run.phase(
      { name: tagged(`review_${i}`, round), kind: "agent", owner: "ds_reviewer", description },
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
    current = await steps.fix(
      tagged(`revise_${i}`, round),
      "Close the reviewer's blocking findings",
      review,
    );
    revised = true;
  }
  if (!review?.approved) {
    return { accepted: false, reason: "the reviewer still had blocking findings" };
  }
  if (revised) {
    const checks = await steps.verify(
      tagged("reverify", round),
      "Re-run the checks: the revision changed code after them",
    );
    if (!checks.passed) return { accepted: false, reason: "the checks failed after the revision" };
  }
  return { accepted: true, build: current };
}

/** A phase's name in a repair round: nothing the first time, `_retry_<n>` in round n */
export const tagged = (name: string, round: number) =>
  round === 0 ? name : `${name}_retry_${round}`;

/**
 * The development loop a design-system run doesn't leave until the work is done: the build, the
 * checks with their fixes, the review with its revisions, then `after` (QA, or Strapi + content
 * + QA), all inside recover(). Checks that stay red, a reviewer that never approves, a QA that
 * keeps finding problems or a stage that throws send the failure to the builder as `repair_<n>`,
 * and the round runs again -- checks, review, `after` -- in the same run, until it passes or the
 * rounds run out (RecoveryExhaustedError). Only a hard failure (cancel, permission breach, the
 * environment: BlockedError) ends it at once.
 */
export async function developUntilDone<T>(
  env: AdwEnv,
  steps: DsSteps,
  input: { prompt: string },
  vars: Record<string, string>,
  opts: {
    build(): Promise<Build>;
    reviewDescription: string;
    after(build: Build, round: number): Promise<{ build: Build; result: T }>;
  },
): Promise<{ build: Build; result: T }> {
  let current: Build | undefined;
  return recover(env.run, {
    stage: "delivery",
    repair: async (failure, round) => {
      current = await steps.fix(`repair_${round}`, "Repair what made the last round fail", {
        status: "fail",
        summary: failure,
        notes_for_next_agent:
          "The run failed with the error in summary. Fix its cause in the code (read the files, the checks' logs in context_handoff/quality/ and the playbooks); if nothing in the code caused it, change nothing and say so. Report every file you changed.",
      });
    },
    attempt: async (round) => {
      if (!current) current = await opts.build();
      const verified = await checksWithFixes(steps, current, round);
      current = verified.build;
      if (!verified.checks.passed) {
        throw new RecoverableError(
          `the checks still failed after ${MAX_FIX_LOOPS - 1} fix(es): ${verified.checks.failures.join("\n").slice(0, 1500)}`,
        );
      }
      const reviewed = await reviewWithRevisions(
        env,
        steps,
        input,
        vars,
        current,
        opts.reviewDescription,
        round,
      );
      if (!reviewed.accepted) throw new RecoverableError(reviewed.reason);
      current = reviewed.build;
      const done = await opts.after(current, round);
      current = done.build;
      return done;
    },
  });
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
  /** git trailers the factory adds under the committer's message, e.g. `Expect-404: /en/x` */
  trailers: string[] = [],
): Promise<void> {
  const { run } = env;
  const files = committedFiles(env);
  const written = await run.phase(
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
  const message =
    trailers.length === 0
      ? written
      : {
          ...written,
          commit_message: `${written.commit_message.trimEnd()}\n\n${trailers.join("\n")}`,
        };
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
  const work = await openBranch(env, input);
  const alreadyDirty = await preflight(env, site, { strapi: false });
  const brief = await writeBrief(env, input, WORKFLOW.workflow);
  // preflight has checked it; a roster without a guide sets no rules
  const guide = loadDesignGuide(run.cfg, run.workspace);
  const rules = guide?.rules ?? DesignGuideRules.parse({});
  const items = checklistItems(guide, WORKFLOW.workflow);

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
        vars: { ...WORKFLOW, brief_path: brief },
        gates: [
          artifactsExist,
          filesNonEmpty,
          componentTarget,
          reuseConsidered,
          carouselRule(rules, componentAsSection),
        ],
      }),
  );
  await run.phase(
    {
      name: "verdict",
      kind: "code",
      owner: QUALITY_OWNER,
      description: "Build the component, or stop for an answer",
    },
    async (ph) => {
      stopIfUnclear(env, ph, plan, "component");
      ph.log({ verdict: "build", component: plan.component, mode: plan.mode, kind: plan.kind });
      ph.phase.summary = `build ${plan.mode} ${plan.component} (${plan.kind})`;
    },
  );
  await copySpec(env, plan.component);
  // A section is wired like one a landing builds (registry, Strapi component, doc, demo, catalog);
  // a primitive only has its doc and demo
  const documented =
    plan.kind === "section"
      ? sectionsWired([
          {
            uid: `site-sections.${plan.component}`,
            source: plan.mode === "adopt" ? "adopt" : "new",
            adopt_from: plan.adopt_from,
          },
        ])
      : componentDocumented(plan.component);
  const builderGates = [diffMatchesClaims, documented];

  const steps = dsSteps(env, site, alreadyDirty, input, WORKFLOW, builderGates);
  // Read before the builder adopts it: adoption takes the page-only entry out of the catalog
  const adoptedRoutes = adoptedFromRoutes(
    [{ source: plan.adopt_from ? "adopt" : "new", adopt_from: plan.adopt_from }],
    run.workspace,
  );
  const urls = [
    `- ${site.next}/design-system/${plan.component}`,
    ...adoptedRoutes.map(
      (route) =>
        `- ${site.next}/${route} (this run adopted the component from this page: it must look and work exactly as before${rules.reference_routes.includes(`/${route}`) ? "; it is also the design guide's reference page: screenshot it at the same widths and hold the component up to it" : ""})`,
    ),
    // A section is judged against the same pattern on the guide's reference page
    ...(plan.kind === "section"
      ? rules.reference_routes
          .filter((route) => !adoptedRoutes.includes(route.replace(/^\//, "")))
          .map(
            (route) =>
              `- ${site.next}${route} (the design guide's reference page: screenshot it at the same widths and compare the component with the same pattern there)`,
          )
      : []),
  ].join("\n");
  let build: Build;
  try {
    ({ build } = await developUntilDone(env, steps, input, WORKFLOW, {
      reviewDescription: "Hold the component to the request, the plan and the design system",
      build: () =>
        run.phase(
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
        ),
      after: async (built, round) => {
        let current = built;
        let qa: Qa | undefined;
        for (let i = 1; i <= DS_MAX_QA; i++) {
          const checked = current;
          qa = await run.phase(
            {
              name: tagged(`qa_${i}`, round),
              kind: "agent",
              owner: "ds_qa",
              retries: 1,
              description: `Open ${plan.component}'s page in a browser at three widths`,
            },
            (ph) =>
              ph.call({
                output: QaOutput,
                prompt: input.prompt,
                previous: checked,
                vars: { ...WORKFLOW, urls, checklist_items: items.join(", ") || "(none)" },
                gates: [
                  qaConsistent,
                  designChecklist(guide?.checklist ?? [], items),
                  consoleClean({ since: Date.now() }),
                ],
              }),
          );
          if (qa.passed || i === DS_MAX_QA) break;
          current = await steps.fix(
            tagged("fix_qa", round),
            "Fix what the browser check found",
            qa,
          );
          const checks = await steps.verify(
            tagged("verify_qa", round),
            "Re-run the checks after the browser fix",
          );
          if (!checks.passed) throw new RecoverableError("the checks failed after the QA fix");
        }
        if (!qa?.passed) {
          throw new RecoverableError(
            `the browser check still found blocking problems: ${(qa?.problems ?? []).map((p) => `${p.where}: ${p.problem}`).join("; ")}`,
          );
        }
        return { build: current, result: qa };
      },
    }));
  } catch (error) {
    if (error instanceof RecoveryExhaustedError) return { accepted: false, reason: error.message };
    throw error;
  }

  await commitWithMessage(env, input, `${plan.mode} ${plan.component}: ${build.summary}`);
  if (!work) return { accepted: true };
  return {
    accepted: true,
    note: reviewNote(work, await pushWork(env, work)),
    outputs: { branch: work.branch },
  };
};
