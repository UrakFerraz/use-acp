import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { QUALITY_OWNER } from "./adw-catalog.ts";
import type { AdwEnv } from "./adws/types.ts";
import { type DesignGuide, guideSection, loadDesignGuide } from "./design-guide.ts";
import { runArgv } from "./quality.ts";

/**
 * What the factory does around a planner so the planner only plans: it hands it a brief of the
 * workspace before it starts, and copies its plan into the repo after.
 *
 * Without a brief, the design-system planner spent most of its 5+ minutes re-reading the same
 * files with `cat` (playbooks, registry, catalog, section docs, Strapi JSON, earlier specs), each
 * turn re-sending its whole context. A brief is a known command, so it is code: the workspace's
 * own script prints it, in milliseconds, the same way every run.
 */

/** What the planner's prompt says when there is no brief. */
export const NO_BRIEF = "(none: read the playbooks and the repo as they say)";

/** Where the brief goes: next to the plan, in the run's handoff folder. */
export function briefPath(env: AdwEnv): string {
  return join(env.run.contextHandoffDir, "brief.md");
}

/**
 * Runs the workspace's `planning.brief` command and saves its stdout as brief.md, followed by the
 * workspace's design guide when the roster names one; returns the path, or NO_BRIEF when there is
 * neither. A brief command that fails is logged and skipped: the planner can still explore, only
 * slower, so the run goes on, with the guide alone when there is one.
 */
export async function writeBrief(
  env: AdwEnv,
  input: { prompt: string },
  workflow: string,
): Promise<string> {
  const { run } = env;
  const planning = run.cfg.planning;
  // preflight has already refused a guide the roster names and the workspace lacks
  const guide = loadDesignGuide(run.cfg, run.workspace);
  if (!planning?.brief && !guide) return NO_BRIEF;
  const command = planning?.brief;
  return run.phase(
    {
      name: "brief",
      kind: "code",
      owner: QUALITY_OWNER,
      description: guide
        ? "Brief the planner on the workspace and its design guide, so it plans instead of exploring"
        : "Brief the planner on the workspace, so it plans instead of exploring",
    },
    async (ph) => {
      const started = Date.now();
      let brief = "";
      let skipped: string | undefined;
      if (command) {
        const { returncode, stdout, stderr } = await runArgv(
          command,
          run.workspace,
          planning?.timeout_seconds ?? 60,
          { ...process.env, FACTORY_REQUEST: input.prompt, FACTORY_WORKFLOW: workflow },
          run.signal,
        );
        if (returncode !== 0 || stdout.trim() === "") {
          skipped = returncode !== 0 ? `exit ${returncode}` : "no output";
          ph.log({ command: command.join(" "), skipped, stderr: stderr.slice(-1000) });
        } else {
          brief = stdout;
        }
      }
      if (brief === "" && !guide) {
        ph.phase.summary = `brief skipped (${skipped}): the planner explores instead`;
        return NO_BRIEF;
      }
      const text = withGuide(brief, guide);
      const path = briefPath(env);
      mkdirSync(run.contextHandoffDir, { recursive: true });
      writeFileSync(path, text);
      const kb = (Buffer.byteLength(text) / 1024).toFixed(1);
      ph.log({
        path,
        size: `${kb}KB`,
        ms: Date.now() - started,
        design_guide: guide?.path ?? null,
      });
      ph.phase.summary = [
        `${kb}KB brief in ${Date.now() - started}ms`,
        guide ? `with ${guide.path}` : undefined,
        skipped ? `workspace brief skipped (${skipped})` : undefined,
      ]
        .filter(Boolean)
        .join(" · ");
      return path;
    },
  );
}

/** The workspace's brief, then its design guide. */
function withGuide(brief: string, guide: DesignGuide | undefined): string {
  if (!guide) return brief;
  const section = guideSection(guide);
  return brief === "" ? section.trimStart() : `${brief.trimEnd()}${section}`;
}

/** `specs/<adw_id>_<slug>.md`, or `_v2`, `_v3`... when that spec already exists. */
export function specPath(workspace: string, adwId: string, slug: string): string {
  for (let n = 1; ; n++) {
    const path = `specs/${adwId}_${slug}${n === 1 ? "" : `_v${n}`}.md`;
    if (!existsSync(join(workspace, path))) return path;
  }
}

/**
 * Copies the plan the planner wrote (`<context_handoff>/plan.md`) into the repo as the run's
 * spec, formats it with `planning.format`, and records it for the run's commit. Code, not the
 * planner: copying a file right is not a judgement call.
 */
export function copySpec(env: AdwEnv, slug: string): Promise<string> {
  const { run } = env;
  return run.phase(
    {
      name: "spec",
      kind: "code",
      owner: QUALITY_OWNER,
      description: "Copy the plan into the repo's specs/",
    },
    async (ph) => {
      const path = specPath(run.workspace, run.adwId, slug);
      mkdirSync(join(run.workspace, "specs"), { recursive: true });
      copyFileSync(join(run.contextHandoffDir, "plan.md"), join(run.workspace, path));
      const format = run.cfg.planning?.format;
      if (format) {
        const { returncode, stderr } = await runArgv(
          [...format, path],
          run.workspace,
          run.cfg.planning?.timeout_seconds ?? 60,
          process.env,
          run.signal,
        );
        // An unformatted spec still says the same: the lint check will name it, not lose it
        if (returncode !== 0) ph.log({ format: `exit ${returncode}`, stderr: stderr.slice(-500) });
      }
      run.recordTouched([path]);
      ph.log({ path });
      ph.phase.summary = path;
      return path;
    },
  );
}
