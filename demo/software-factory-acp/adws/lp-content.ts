import { isAbsolute, join } from "node:path";
import { QUALITY_OWNER } from "../adw-catalog.ts";
import { validateConfig } from "../config.ts";
import { type ContentEdit, ContentEditOutput, type Qa, QaOutput } from "../data-types.ts";
import { consoleClean, qaConsistent } from "../design-system-gates.ts";
import { BlockedError } from "../errors.ts";
import { type Gate, GateReport } from "../gates.ts";
import { request } from "./helpers.ts";
import { publicProblem, type ReleaseEnv } from "./lp-release.ts";
import type { AdwEnv, AdwFn } from "./types.ts";

/** The editor's report must say what changed, and where on the public site it shows */
export function contentReported(siteUrl: string): Gate {
  return {
    name: "content_reported",
    run(envelope) {
      const report = new GateReport();
      const changed = Array.isArray(envelope.changed) ? envelope.changed : [];
      const pages = Array.isArray(envelope.pages) ? (envelope.pages as string[]) : [];
      report.check("changed", changed.length > 0, "list every entry you changed");
      report.check("pages", pages.length > 0, "list the public pages that show the change");
      for (const page of pages) {
        report.check(page, page.startsWith(`${siteUrl}/`) || page === siteUrl, `not on ${siteUrl}`);
      }
      return report;
    },
  };
}

function releaseOf(env: AdwEnv): ReleaseEnv {
  if (!env.release) throw new Error("lp_content needs env.release (adwEnv provides it)");
  return env.release;
}

/**
 * ADW lp_content -- a text, banner or image change on the live site, published directly.
 *
 * preflight (production's content editor can run) -> the request's images uploaded to production's
 * media library -> the edit, published, through production's Strapi MCP -> the pages answer from
 * the internet (Strapi's webhook has Next refresh them) -> a browser check of each page. Content
 * needs no deploy and no approval; a failed check leaves the content as published and says why.
 */
export const lpContent: AdwFn = async (env, input) => {
  const { run } = env;
  const rel = releaseOf(env);
  await request(env, input, { attachments: run.attachments.length });
  await run.phase(
    {
      name: "preflight",
      kind: "code",
      owner: QUALITY_OWNER,
      description:
        "Check production's content editor can reach Strapi before any agent spends tokens",
    },
    async (ph) => {
      const problems = validateConfig(run.cfg, ["content_editor_prod"], rel.env);
      if (problems.length > 0) {
        throw new BlockedError(`production's content editor can't run: ${problems.join("; ")}`);
      }
      ph.phase.summary = `${run.attachments.length} attachment(s) to upload`;
    },
  );

  const uploaded: Array<{ id: number; name: string; url: string }> = [];
  if (run.attachments.length > 0) {
    await run.phase(
      {
        name: "upload_media",
        kind: "code",
        owner: QUALITY_OWNER,
        description: "Upload the request's images to production's media library",
      },
      async (ph) => {
        for (const file of run.attachments) {
          const path = isAbsolute(file) ? file : join(run.workspace, file);
          uploaded.push(await rel.uploadMedia(path));
        }
        ph.log({ uploaded: uploaded.map((u) => `${u.name} (#${u.id})`).join(", ") });
        ph.phase.summary = `${uploaded.length} file(s) in the media library`;
      },
    );
  }

  const edit: ContentEdit = await run.phase(
    {
      name: "content",
      kind: "agent",
      owner: "content_editor_prod",
      retries: 1,
      description: "Make the change in production's Strapi and publish it",
    },
    (ph) =>
      ph.call({
        output: ContentEditOutput,
        prompt: input.prompt,
        vars: {
          workflow: "content",
          site_url: rel.siteUrl,
          uploaded: uploaded.length
            ? uploaded.map((u) => `- #${u.id} ${u.name} (${u.url})`).join("\n")
            : "(none)",
          slug: "(none)",
          spec_path: "(none)",
        },
        gates: [contentReported(rel.siteUrl)],
      }),
  );

  await run.phase(
    {
      name: "revalidate",
      kind: "code",
      owner: QUALITY_OWNER,
      description: "Wait for the changed pages to answer from the internet, still noindex",
    },
    async (ph) => {
      const started = Date.now();
      let problems: string[] = [];
      for (;;) {
        problems = [];
        for (const page of edit.pages) {
          const problem = publicProblem(page, await rel.probe(page), { status: 200 });
          if (problem) problems.push(problem);
        }
        if (problems.length === 0 || Date.now() - started > rel.smokeWaitMs) break;
        await rel.sleep(10_000, run.signal);
      }
      if (problems.length > 0)
        throw new Error(`the changed pages do not answer: ${problems.join("; ")}`);
      ph.phase.summary = `${edit.pages.length} page(s) answer`;
    },
  );

  const qa: Qa = await run.phase(
    {
      name: "qa_prod",
      kind: "agent",
      owner: "prod_qa",
      retries: 1,
      description:
        "Open the changed pages in production at three widths and check the change shows",
    },
    (ph) =>
      ph.call({
        output: QaOutput,
        prompt: input.prompt,
        previous: edit,
        vars: {
          urls: edit.pages.map((p) => `- ${p}`).join("\n"),
          branch: "(none: a content change, described in previous_envelope)",
        },
        gates: [qaConsistent, consoleClean({ since: Date.now() })],
      }),
  );
  if (!qa.passed) {
    return {
      accepted: false,
      reason: `the content is published, and production's browser check found problems: ${qa.problems.map((p) => `${p.where}: ${p.problem}`).join("; ")}`,
    };
  }
  return { accepted: true, note: `Published: ${edit.pages.join(", ")}` };
};
