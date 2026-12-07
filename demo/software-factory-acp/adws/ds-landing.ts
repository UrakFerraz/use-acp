import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DS_MAX_QA, QUALITY_OWNER } from "../adw-catalog.ts";
import {
  type Build,
  BuildOutput,
  type Content,
  ContentOutput,
  type LandingPlan,
  LandingPlanOutput,
  type Qa,
  QaOutput,
} from "../data-types.ts";
import {
  adoptionRequest,
  adoptionsNeeded,
  consoleClean,
  contentFor,
  draftOnly,
  landingBuilt,
  landingTarget,
  missingDocumented,
  qaConsistent,
  sectionsRegistered,
} from "../design-system-gates.ts";
import type { DevServers } from "../dev-servers.ts";
import { BlockedError, RecoverableError } from "../errors.ts";
import { artifactsExist, diffMatchesClaims, filesNonEmpty } from "../gates.ts";
import { missingComponentsPath, renderMissingComponents } from "../missing-components.ts";
import { copySpec, writeBrief } from "../planning.ts";
import { RecoveryExhaustedError } from "../recovery.ts";
import {
  commitWithMessage,
  developUntilDone,
  dsSteps,
  preflight,
  settle,
  siteOf,
  tagged,
} from "./ds-component.ts";
import { request } from "./helpers.ts";
import type { AdwEnv, AdwFn, AdwResult } from "./types.ts";

const LANDING = { workflow: "landing" };

/**
 * Writes the plan's missing components into MISSING-COMPONENTS.md beside the page's route, from
 * the plan itself: the file is the run's own, and the builder never has to get it right.
 */
function documentMissing(env: AdwEnv, plan: LandingPlan): Promise<void> {
  const { run } = env;
  return run.phase(
    {
      name: "document_missing",
      kind: "code",
      owner: QUALITY_OWNER,
      description: `Document the ${plan.missing_components.length} component(s) the page needs and the design system doesn't have`,
    },
    async (ph) => {
      const path = missingComponentsPath(plan.slug);
      const full = join(run.workspace, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, renderMissingComponents(plan.slug, plan.missing_components));
      run.recordTouched([path]);
      ph.log({ path, missing: plan.missing_components.map((m) => m.name).join(", ") });
      ph.phase.summary = `${plan.missing_components.length} missing · ${path}`;
    },
  );
}

/**
 * Waits for Strapi to load the single type the builder wrote: its generated types settle, and
 * `/api/<slug>` stops answering 403. The content editor's MCP session only lists the type's
 * tools once that has happened.
 */
function strapiReady(
  env: AdwEnv,
  site: DevServers,
  alreadyDirty: string[],
  slug: string,
  name = "strapi_ready",
): Promise<void> {
  return env.run.phase(
    {
      name,
      kind: "code",
      owner: QUALITY_OWNER,
      description: `Wait for Strapi to load and open the ${slug} single type`,
    },
    async (ph) => {
      await settle(env, site, ph, alreadyDirty);
      if (!(await site.strapiServes(`/api/${slug}`))) {
        // Strapi gone altogether is the engineer's to fix; one that is up but never loaded the
        // schema has a schema or reload error the builder can fix from the code
        if (!(await site.reachable(`${site.strapi}/_health`))) {
          throw new BlockedError(
            `Strapi at ${site.strapi} stopped answering while loading ${slug}: look at its terminal, restart it, then retry`,
          );
        }
        throw new RecoverableError(
          `Strapi at ${site.strapi} is up but never served /api/${slug}: the single type's schema or its generated types have an error that stops Strapi loading it. Read strapi/src/api/${slug}/ (schema.json, the components it lists) and strapi/types/generated/, run node .factory/check-strapi-schemas.mjs, fix the cause.`,
        );
      }
      ph.phase.summary = `/api/${slug} served`;
    },
  );
}

/** The content editor writes (or, after QA, corrects) the page's draft through Strapi's MCP. */
function writeContent(
  env: AdwEnv,
  input: { prompt: string },
  slug: string,
  name: string,
  previous: object,
  description: string,
): Promise<Content> {
  return env.run.phase(
    { name, kind: "agent", owner: "content_editor", retries: 1, description },
    (ph) =>
      ph.call({
        output: ContentOutput,
        prompt: input.prompt,
        previous,
        vars: LANDING,
        gates: [draftOnly, contentFor(slug)],
      }),
  );
}

/**
 * Stops the run before anything is built when the plan can't be: the request names no page
 * (the planner's `unclear`), or the page needs page-only sections adopted first. The adoptions
 * come from the catalog, so a planner that says `build` over a page-only section is still
 * stopped. Spec copies the planner made go too: nothing of a page that won't exist stays.
 */
function decide(env: AdwEnv, plan: LandingPlan): Promise<void> {
  const { run } = env;
  return run.phase(
    {
      name: "verdict",
      kind: "code",
      owner: QUALITY_OWNER,
      description: "Build the page, or stop for an answer or for sections to adopt first",
    },
    async (ph) => {
      const dropSpecs = () => {
        for (const artifact of plan.artifacts) {
          if (artifact.startsWith("specs/")) rmSync(join(run.workspace, artifact), { force: true });
        }
      };
      if (plan.verdict === "unclear") {
        dropSpecs();
        ph.log({ verdict: "unclear", question: plan.question });
        throw new BlockedError(
          `The request doesn't say which page to build, so nothing was built. ${plan.question} Answer it in a new request.`,
        );
      }
      const adoptions = adoptionsNeeded(plan, run.workspace);
      if (plan.verdict === "needs_adoption" || adoptions.length > 0) {
        dropSpecs();
        ph.log({ verdict: "needs_adoption", adopt: adoptions.map((a) => a.slug).join(", ") });
        const steps = adoptions.map((a) => `- ${adoptionRequest(a)}`).join("\n");
        throw new BlockedError(
          adoptions.length > 0
            ? `${plan.slug ? `/${plan.slug}` : "This page"} needs ${adoptions.length} page-only section(s) adopted into the design system first, so nothing was built. Run each, then this request again:\n${steps}`
            : `The planner says this page needs sections adopted first, but none of its missing components is a page-only section in the catalog: ${plan.summary}`,
        );
      }
      ph.log({ verdict: "build", slug: plan.slug, replaces: plan.replaces || null });
      ph.phase.summary = plan.replaces
        ? `build /${plan.slug}, replacing the static page`
        : `build /${plan.slug}`;
    },
  );
}

/** The chat note naming what the page was built without, and where that is written down. */
export function missingNote(plan: LandingPlan): string | undefined {
  if (plan.missing_components.length === 0) return undefined;
  const names = plan.missing_components.map((m) => `\`${m.name}\``).join(", ");
  return `Built without ${plan.missing_components.length} missing component(s): ${names}. Each is written up as a ds_component request in \`${missingComponentsPath(plan.slug)}\`.`;
}

/**
 * ADW ds_landing -- one landing page from a prompt and its attachments, built only from the
 * design system's existing sections.
 *
 * The planner lays the page out from registered sections; what it needs and the design system
 * lacks is left off the page and documented in MISSING-COMPONENTS.md, never blocking the run.
 * The builder writes the Strapi single type and the Next route; the workspace's checks and a
 * reviewer hold the code to the playbooks; once Strapi serves the type, the content editor writes
 * the page as a draft through Strapi's MCP server; QA opens the draft preview in a browser, with
 * one fix round. Only work that passed all of it is committed, once.
 */
export const dsLanding: AdwFn = async (env, input) => {
  const { run } = env;
  const site = siteOf(env);
  await request(env, input, { attachments: run.attachments.length });
  const alreadyDirty = await preflight(env, site, { strapi: true });
  const brief = await writeBrief(env, input, LANDING.workflow);

  const plan = await run.phase(
    {
      name: "plan",
      kind: "agent",
      owner: "ds_planner",
      retries: 1,
      description: "Lay the page out from the sections the design system already has",
    },
    (ph) =>
      ph.call({
        output: LandingPlanOutput,
        prompt: input.prompt,
        vars: { ...LANDING, brief_path: brief },
        gates: [artifactsExist, filesNonEmpty, landingTarget, sectionsRegistered],
      }),
  );
  await decide(env, plan);
  await copySpec(env, plan.slug);
  const note = missingNote(plan);
  const finish = (result: AdwResult): AdwResult => (note ? { ...result, note } : result);
  if (plan.missing_components.length > 0) await documentMissing(env, plan);

  const builderGates = [
    diffMatchesClaims,
    landingBuilt(
      plan.slug,
      plan.sections.map((s) => s.uid),
    ),
    ...(plan.missing_components.length > 0
      ? [missingDocumented(plan.slug, plan.missing_components)]
      : []),
  ];
  const steps = dsSteps(env, site, alreadyDirty, input, LANDING, builderGates);

  // QA reads PREVIEW_SECRET itself (the playbook says where): it never goes into a prompt or trace
  const published = `${site.next}/${plan.slug}`;
  const urls = [
    `- ${site.next}/api/preview?secret=<PREVIEW_SECRET from next/.env>&url=/${plan.slug}&status=draft (the draft: the page to check)`,
    `- ${published} (published view: it answers 404 until someone publishes, which is expected, and so are the dev server's two not-found messages, the script tag and the negative time stamp; any other console error there is not, and the draft view never shows it, so open this one too)`,
  ].join("\n");

  let current: Build;
  let content: Content;
  try {
    const done = await developUntilDone(env, steps, input, LANDING, {
      reviewDescription: "Hold the page to the request, the plan and the design system",
      build: () =>
        run.phase(
          {
            name: "build",
            kind: "agent",
            owner: "ds_builder",
            retries: 1,
            description: `Build /${plan.slug}: its Strapi single type and its Next route`,
          },
          (ph) =>
            ph.call({
              output: BuildOutput,
              prompt: input.prompt,
              previous: plan,
              vars: LANDING,
              gates: builderGates,
            }),
        ),
      // Strapi, the draft and the browser: a failure in any of them goes back to the builder
      after: async (built, round) => {
        let work = built;
        await strapiReady(env, site, alreadyDirty, plan.slug, tagged("strapi_ready", round));
        let written = await writeContent(
          env,
          input,
          plan.slug,
          tagged("content", round),
          work,
          `Write /${plan.slug}'s content into Strapi as a draft`,
        );
        let qa: Qa | undefined;
        for (let i = 1; i <= DS_MAX_QA; i++) {
          const draft = written;
          qa = await run.phase(
            {
              name: tagged(`qa_${i}`, round),
              kind: "agent",
              owner: "ds_qa",
              retries: 1,
              description: `Open /${plan.slug}'s draft in a browser at three widths`,
            },
            (ph) =>
              ph.call({
                output: QaOutput,
                prompt: input.prompt,
                previous: draft,
                vars: { ...LANDING, urls },
                gates: [qaConsistent, consoleClean({ since: Date.now(), allow404: [published] })],
              }),
          );
          if (qa.passed || i === DS_MAX_QA) break;
          // The fix may touch code, schema or neither; the content editor then corrects the draft
          work = await steps.fix(
            tagged("fix_qa", round),
            "Fix what the browser check found in the code",
            qa,
          );
          const checks = await steps.verify(
            tagged("verify_qa", round),
            "Re-run the checks after the browser fix",
          );
          if (!checks.passed) throw new RecoverableError("the checks failed after the QA fix");
          await strapiReady(env, site, alreadyDirty, plan.slug, tagged("strapi_ready_qa", round));
          written = await writeContent(
            env,
            input,
            plan.slug,
            tagged("content_qa", round),
            qa,
            "Correct the draft where the browser check found its content wrong",
          );
        }
        if (!qa?.passed) {
          throw new RecoverableError(
            `the browser check still found blocking problems: ${(qa?.problems ?? []).map((p) => `${p.where}: ${p.problem}`).join("; ")}`,
          );
        }
        return { build: work, result: written };
      },
    });
    current = done.build;
    content = done.result;
  } catch (error) {
    if (error instanceof RecoveryExhaustedError) {
      return finish({ accepted: false, reason: error.message });
    }
    throw error;
  }

  await commitWithMessage(
    env,
    input,
    `landing /${plan.slug} (draft ${content.document_id}): ${current.summary}`,
  );
  return finish({ accepted: true });
};
