import { DS_MAX_QA, QUALITY_OWNER } from "../adw-catalog.ts";
import { type Build, BuildOutput, ChangePlanOutput, type Qa, QaOutput } from "../data-types.ts";
import { consoleClean, qaConsistent } from "../design-system-gates.ts";
import type { DevServers } from "../dev-servers.ts";
import { RecoverableError } from "../errors.ts";
import { artifactsExist, diffMatchesClaims, type Gate, GateReport } from "../gates.ts";
import { copySpec, writeBrief } from "../planning.ts";
import { RecoveryExhaustedError } from "../recovery.ts";
import {
  commitWithMessage,
  developUntilDone,
  dsSteps,
  preflight,
  siteOf,
  stopIfUnclear,
  tagged,
} from "./ds-component.ts";
import { request } from "./helpers.ts";
import { openBranch, pushWork, reviewNote } from "./lp-branch.ts";
import { EXPECT_404 } from "./lp-release.ts";
import type { AdwFn } from "./types.ts";

const WORKFLOW = { workflow: "change" };

/** A built plan names the pages that show the change, on the dev server QA opens */
export function qaUrlsOnSite(site: string): Gate {
  return {
    name: "qa_urls_on_site",
    run(envelope) {
      const report = new GateReport();
      if (envelope.verdict === "unclear") return report.check("verdict", true, "unclear: no pages");
      const urls = Array.isArray(envelope.qa_urls) ? (envelope.qa_urls as string[]) : [];
      report.check("qa_urls", urls.length > 0, "list the pages that show the change");
      for (const url of urls) {
        report.check(
          url,
          url.startsWith(`${site}/`) || url === site,
          `not on the dev server ${site}`,
        );
      }
      const missing = Array.isArray(envelope.expect_404) ? (envelope.expect_404 as string[]) : [];
      for (const url of missing) {
        report.check(`expect_404 ${url}`, urls.includes(url), "list it in qa_urls too, for QA");
      }
      return report;
    },
  };
}

/** The QA list: each page, and the ones the change makes answer 404 said so */
export function qaUrlList(plan: { qa_urls: string[]; expect_404: string[] }): string {
  const missing = new Set(plan.expect_404);
  return plan.qa_urls
    .map((url) =>
      missing.has(url)
        ? `- ${url} (must answer 404 with the site's not-found page: that is the change. The browser logs this 404 as a console error, which is expected here)`
        : `- ${url}`,
    )
    .join("\n");
}

/**
 * Each page QA opened answers what the plan says: 404 for the ones the change makes missing, a
 * page (2xx) or a redirect (3xx) for the others. A not-found page that answers 200 is exactly the
 * bug a 404 change fixes, and the browser can't tell it apart.
 */
export function pagesAnswer(
  site: DevServers,
  plan: { qa_urls: string[]; expect_404: string[] },
): Gate {
  const missing = new Set(plan.expect_404);
  return {
    name: "pages_answer",
    async run() {
      const report = new GateReport();
      for (const url of plan.qa_urls) {
        const status = await site.status(url);
        const shown = status ?? "no answer";
        if (missing.has(url)) {
          report.check(url, status === 404, `answers ${shown}, and the plan says 404`);
        } else {
          report.check(
            url,
            status !== undefined && status >= 200 && status < 400,
            `answers ${shown}: the page is missing or broken`,
          );
        }
      }
      return report;
    },
  };
}

/**
 * ADW lp_change -- one fix, layout adjustment or feature in launchpad, for review.
 *
 * The card's aos/* branch, cut from production -> preflight (the dev servers answer) -> brief ->
 * plan (the cause, the files, the pages that show it) -> build -> checks with fixes -> review ->
 * the pages in a browser at three widths, with one fix -> one commit -> push. The engineer
 * approves it on the card; lp_release puts it in production.
 */
export const lpChange: AdwFn = async (env, input) => {
  const { run } = env;
  const site = siteOf(env);
  await request(env, input, { attachments: run.attachments.length });
  const work = await openBranch(env, input, { required: true });
  const alreadyDirty = await preflight(env, site, { strapi: false });
  const brief = await writeBrief(env, input, WORKFLOW.workflow);

  const plan = await run.phase(
    {
      name: "plan",
      kind: "agent",
      owner: "ds_planner",
      retries: 1,
      description: "Find the cause and plan the change, with the pages that show it",
    },
    (ph) =>
      ph.call({
        output: ChangePlanOutput,
        prompt: input.prompt,
        vars: { ...WORKFLOW, brief_path: brief },
        gates: [artifactsExist, qaUrlsOnSite(site.next)],
      }),
  );
  await run.phase(
    {
      name: "verdict",
      kind: "code",
      owner: QUALITY_OWNER,
      description: "Build the change, or stop for an answer",
    },
    async (ph) => {
      stopIfUnclear(env, ph, plan, "change");
      ph.log({ verdict: "build", kind: plan.kind, slug: plan.slug, files: plan.files.join(", ") });
      ph.phase.summary = `${plan.kind}: ${plan.slug}`;
    },
  );
  await copySpec(env, plan.slug);

  const steps = dsSteps(env, site, alreadyDirty, input, WORKFLOW, [diffMatchesClaims]);
  const urls = qaUrlList(plan);
  let build: Build;
  try {
    ({ build } = await developUntilDone<Qa>(env, steps, input, WORKFLOW, {
      reviewDescription: "Hold the change to the request and the plan, and look for regressions",
      build: () =>
        run.phase(
          {
            name: "build",
            kind: "agent",
            owner: "ds_builder",
            retries: 1,
            description: `Make the ${plan.kind}: ${plan.summary}`,
          },
          (ph) =>
            ph.call({
              output: BuildOutput,
              prompt: input.prompt,
              previous: plan,
              vars: WORKFLOW,
              gates: [diffMatchesClaims],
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
              description: "Open the pages the change shows on, at three widths",
            },
            (ph) =>
              ph.call({
                output: QaOutput,
                prompt: input.prompt,
                previous: checked,
                vars: { ...WORKFLOW, urls, checklist_items: "(none)" },
                gates: [
                  qaConsistent,
                  consoleClean({ since: Date.now(), allow404: plan.expect_404 }),
                  pagesAnswer(site, plan),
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

  await commitWithMessage(
    env,
    input,
    `${plan.kind} ${plan.slug}: ${build.summary}`,
    plan.expect_404.map((url) => `${EXPECT_404}: ${new URL(url).pathname}`),
  );
  const head = await pushWork(env, work as NonNullable<typeof work>);
  return {
    accepted: true,
    note: reviewNote(work as NonNullable<typeof work>, head),
    outputs: { branch: (work as NonNullable<typeof work>).branch },
  };
};
