import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adwById, remainingPlanned } from "../adw-catalog.ts";
import { loadConfig } from "../config.ts";
import {
  CATALOG,
  CATALOG_DEMOS,
  landingDir,
  landingSchemaPath,
  PLAYWRIGHT_OUTPUT,
  PORTINARI_ROUTES,
  SECTION_REGISTRY,
} from "../design-system-gates.ts";
import type { DevServers } from "../dev-servers.ts";
import { BlockedError } from "../errors.ts";
import type { NodeGit } from "../git.ts";
import type { QualityResult } from "../quality.ts";
import type { Run } from "../runner.ts";
import {
  envelopeText,
  fakeSite,
  initRepo,
  makeRun,
  scriptedMember,
  TEST_DESIGN_GUIDE,
} from "../test-support.ts";
import { dsLanding } from "./ds-landing.ts";
import type { AdwEnv } from "./types.ts";

const CONFIG = loadConfig("design-system");
const SPEC = adwById("ds_landing");
const SLUG = "dia-dos-pais";
/** Registered in the test workspace; the page opens and closes as its design guide says */
const SECTIONS = [
  "portinari-sections.hero",
  "portinari-sections.manifesto",
  "portinari-sections.cta-band",
];
const MISSING_FILE = `${landingDir(SLUG)}/MISSING-COMPONENTS.md`;

let dir: string;
let git: NodeGit;

function put(path: string, text: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

/** A launchpad-like repo with the registry and the proxy's routes committed. */
async function freshWorkspace(): Promise<void> {
  dir = mkdtempSync(join(tmpdir(), "factory-ds-landing-"));
  git = await initRepo(dir);
  put(
    SECTION_REGISTRY,
    `export const SECTIONS = {\n${SECTIONS.map((uid) => `  '${uid}': {},`).join("\n")}\n};\n`,
  );
  put(PORTINARI_ROUTES, "export const PORTINARI_PATHS = ['lancamentos'] as const;\n");
  put(TEST_DESIGN_GUIDE.path, TEST_DESIGN_GUIDE.text);
  await git.run(["add", "--", SECTION_REGISTRY, PORTINARI_ROUTES, TEST_DESIGN_GUIDE.path]);
  await git.run(["commit", "-q", "-m", "launchpad"]);
}

beforeEach(freshWorkspace);

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Scenario {
  /** One verdict per verify phase, the last repeating */
  checks: boolean[];
  reviews: boolean[];
  qa: boolean[];
  /** The plan's missing components */
  missing?: string[];
  /** The plan builds a new section, portinari-sections.faq, before the page */
  newSection?: boolean;
}

const SCENARIOS: Record<string, Scenario> = {
  "all green": { checks: [true], reviews: [true], qa: [true] },
  "missing components": { checks: [true], reviews: [true], qa: [true], missing: ["faq"] },
  "new section": { checks: [true], reviews: [true], qa: [true], newSection: true },
  "checks always red": { checks: [false], reviews: [true], qa: [true] },
  "checks red once": { checks: [false, true], reviews: [true], qa: [true] },
  "review rejects once": { checks: [true], reviews: [false, true], qa: [true] },
  "review always rejects": { checks: [true], reviews: [false], qa: [true] },
  "qa fails once": { checks: [true], reviews: [true], qa: [false, true] },
  "qa always fails": { checks: [true], reviews: [true], qa: [false] },
};

function quality(passed: boolean): QualityResult {
  return {
    passed,
    checks: [
      {
        name: "typecheck",
        command: "node tsc --noEmit -p next",
        returncode: passed ? 0 : 2,
        passed,
        skipped: false,
        duration_seconds: 0.1,
        output_artifact: "typecheck.log",
        output_tail: passed ? "" : "page.tsx(3,7): error TS2322",
      },
    ],
    failures: passed ? [] : ["typecheck: exited 2\npage.tsx(3,7): error TS2322"],
    artifacts: ["typecheck.log"],
  };
}

const pick = (list: boolean[], i: number) => list[Math.min(i, list.length - 1)] ?? true;

/** The planner writes its plan where the run hands off, and the spec copy. */
function planner(run: () => Run, extra: Record<string, unknown> = {}) {
  return () => {
    const handoff = run().contextHandoffDir;
    mkdirSync(handoff, { recursive: true });
    writeFileSync(join(handoff, "plan.md"), "# Plan: dia dos pais\n");
    return envelopeText({
      status: "success",
      summary: "a Father's Day landing",
      slug: SLUG,
      title: "Dia dos Pais",
      sections: SECTIONS.map((uid) => ({ uid, purpose: "", content: "" })),
      artifacts: [join(handoff, "plan.md")],
      ...extra,
    });
  };
}

let edits = 0;
/** The builder leaves the single type, the route and the proxy entry. */
function builder(opts: { zone?: string[] } = {}) {
  return () => {
    put(
      landingSchemaPath(SLUG),
      JSON.stringify({
        kind: "singleType",
        options: { draftAndPublish: true },
        attributes: {
          title: { type: "string" },
          dynamic_zone: { type: "dynamiczone", components: opts.zone ?? SECTIONS },
        },
      }),
    );
    put(
      `${landingDir(SLUG)}/page.tsx`,
      `export const instant = false;\nexport default function Page() { return <LandingPage singleType="${SLUG}" />; } // ${++edits}\n`,
    );
    put(PORTINARI_ROUTES, `export const PORTINARI_PATHS = ['lancamentos', '${SLUG}'] as const;\n`);
    return envelopeText({
      status: "success",
      summary: "the dia-dos-pais single type and route",
      changed_files: [landingSchemaPath(SLUG), `${landingDir(SLUG)}/page.tsx`, PORTINARI_ROUTES],
    });
  };
}

const FAQ = "portinari-sections.faq";
/** The page with a new FAQ section before the closing band */
const WITH_FAQ = [...SECTIONS.slice(0, -1), FAQ, ...SECTIONS.slice(-1)];

/** A plan whose page needs one section built (new) or adopted, before the closing band. */
function sectionPlan(section: Record<string, unknown>): Record<string, unknown> {
  const sections: Record<string, unknown>[] = SECTIONS.map((uid) => ({ uid }));
  sections.splice(-1, 0, section);
  return { sections };
}

/**
 * The builder's sections phase: each section registered and wired as the component playbook
 * says; `pageOnly` set when an adopted section's catalog entry is left page-only.
 */
function sectionBuilder(
  opts: { uid?: string; documented?: boolean; catalog?: string } = {},
): () => string {
  return () => {
    const uid = opts.uid ?? FAQ;
    const name = uid.replace("portinari-sections.", "");
    put(
      SECTION_REGISTRY,
      `export const SECTIONS = {\n${[...SECTIONS, uid].map((u) => `  '${u}': {},`).join("\n")}\n};\n`,
    );
    const json = `strapi/src/components/portinari-sections/${name}.json`;
    put(json, "{}\n");
    const base = `next/components/portinari/sections/${name}`;
    put(`${base}.tsx`, `export const Section = () => null; // ${++edits}\n`);
    const files = [SECTION_REGISTRY, json, `${base}.tsx`];
    if (opts.documented !== false) {
      put(`${base}.md`, `# ${name}\n`);
      put(`${base}.demo.tsx`, "export default function Demo() { return null; }\n");
      put(CATALOG_DEMOS, `export const DEMOS = {\n  '${name}': () => import('./x'),\n};\n`);
      files.push(`${base}.md`, `${base}.demo.tsx`, CATALOG_DEMOS);
    }
    if (opts.catalog !== undefined) {
      put(CATALOG, opts.catalog);
      files.push(CATALOG);
    }
    return envelopeText({
      status: "success",
      summary: `${uid} built`,
      changed_files: files,
    });
  };
}

function content(extra: Record<string, unknown> = {}) {
  return envelopeText({
    status: "success",
    summary: "two sections written",
    single_type: SLUG,
    document_id: "doc123",
    content_status: "draft",
    sections_written: 2,
    ...extra,
  });
}

async function runScenario(
  scenario: Scenario,
  opts: {
    site?: DevServers;
    builderReplies?: (() => string)[];
    contentReplies?: string[];
    /** One planner reply per entry, each overriding the default plan's fields */
    plans?: Record<string, unknown>[];
    /** Replaces the scenario's QA replies */
    qaReplies?: Parameters<typeof scriptedMember>[1];
  } = {},
) {
  let review = 0;
  let qaIndex = 0;
  let verify = 0;
  let theRun: Run | undefined;
  const currentRun = () => theRun as Run;
  const missing = (scenario.missing ?? []).map((name) => ({
    name,
    purpose: `the ${name}`,
    placement: "after portinari-sections.manifesto",
    evidence: "the request",
  }));
  const faq = { uid: FAQ, source: "new", pattern: "FAQ", spec: "items: question, answer" };
  const plans = opts.plans ?? [scenario.newSection ? sectionPlan(faq) : {}];
  const builderReplies =
    opts.builderReplies ??
    (scenario.newSection ? [sectionBuilder(), builder({ zone: WITH_FAQ })] : [builder()]);
  const members = {
    ds_planner: scriptedMember(
      "ds_planner",
      plans.map((extra) => planner(currentRun, { missing_components: missing, ...extra })),
    ),
    ds_builder: scriptedMember("ds_builder", builderReplies),
    ds_reviewer: scriptedMember("ds_reviewer", [
      () =>
        envelopeText(
          pick(scenario.reviews, review++)
            ? { status: "success", approved: true, findings: [] }
            : { status: "success", approved: false, blocking: ["the page has no title"] },
        ),
    ]),
    content_editor: scriptedMember("content_editor", opts.contentReplies ?? [content()]),
    ds_qa: scriptedMember(
      "ds_qa",
      opts.qaReplies ?? [
        () =>
          envelopeText(
            pick(scenario.qa, qaIndex++)
              ? { status: "success", passed: true, checked_urls: ["http://site.test/x"] }
              : {
                  status: "success",
                  passed: false,
                  checked_urls: ["http://site.test/x"],
                  problems: [{ where: "375px", problem: "the manifesto overflows" }],
                },
          ),
      ],
    ),
    committer: scriptedMember("committer", [
      envelopeText({ status: "success", commit_message: "feat(portinari): add /dia-dos-pais" }),
    ]),
  };
  const { run, recorder } = makeRun({ dir, git, members, adw: "ds_landing", config: CONFIG });
  theRun = run;
  const next = async () => quality(pick(scenario.checks, verify++));
  const env: AdwEnv = {
    run,
    quality: { runTests: next, runQuality: next },
    changes: {
      capture: async () => {
        throw new Error("ds_landing never captures a change set");
      },
    },
    git: { rev: async () => "a".repeat(40) },
    site: opts.site ?? fakeSite().site,
  };
  let error: unknown;
  let result: Awaited<ReturnType<typeof dsLanding>> | undefined;
  try {
    result = await dsLanding(env, { prompt: "a Father's Day page like the screenshot" });
  } catch (e) {
    error = e;
  }
  return { names: recorder.phaseNames(), result, error, recorder, members };
}

async function lastCommit(): Promise<{ subject: string; files: string[] }> {
  const subject = (await git.run(["log", "-1", "--format=%s"])).stdout.trim();
  const files = (await git.run(["show", "--name-only", "--format=", "HEAD"])).stdout
    .trim()
    .split("\n")
    .filter(Boolean);
  return { subject, files };
}

function isOrderedSubsequence(actual: string[], planned: string[]): boolean {
  let i = 0;
  for (const name of actual) {
    while (i < planned.length && planned[i] !== name) i++;
    if (i === planned.length) return false;
    i++;
  }
  return true;
}

describe("ds_landing conforms to its catalog plan", () => {
  const planned = SPEC?.plannedPhases ?? [];
  const plannedNames = planned.map((p) => p.name);

  it("the all-green run is exactly the plan's certain phases, and is committed once", async () => {
    const { names, result, error } = await runScenario(SCENARIOS["all green"] as Scenario);
    expect(error).toBeUndefined();
    expect(result).toEqual({ accepted: true });
    expect(names).toEqual(planned.filter((p) => !p.optional).map((p) => p.name));
    const commit = await lastCommit();
    expect(commit.subject).toBe("feat(portinari): add /dia-dos-pais");
    expect(commit.files.sort()).toEqual(
      [
        landingSchemaPath(SLUG),
        `${landingDir(SLUG)}/page.tsx`,
        PORTINARI_ROUTES,
        `specs/abc12345_${SLUG}.md`,
      ].sort(),
    );
  });

  // Runs every scenario in turn: seconds of work, past vitest's 5 s default on a loaded machine
  it("every scenario runs an ordered subsequence of the plan, and together they reach all of it", async () => {
    const reached = new Set<string>();
    for (const scenario of Object.values(SCENARIOS)) {
      // Each scenario builds /dia-dos-pais: a repo where an earlier one did has the slug taken
      rmSync(dir, { recursive: true, force: true });
      await freshWorkspace();
      const { names: all } = await runScenario(scenario);
      // The first round is the plan; a repair round re-runs the loop as <phase>_retry_<n>
      const repair = all.indexOf("repair_1");
      const names = repair === -1 ? all : all.slice(0, repair + 1);
      expect(isOrderedSubsequence(names, plannedNames), names.join(" > ")).toBe(true);
      expect(remainingPlanned(planned, names).every((p) => plannedNames.includes(p.name))).toBe(
        true,
      );
      for (const name of names) reached.add(name);
    }
    expect([...reached].sort()).toEqual([...plannedNames].sort());
  }, 30_000);

  it("phase owners and kinds match the plan", async () => {
    const { recorder } = await runScenario(SCENARIOS["qa fails once"] as Scenario);
    for (const phase of recorder.phases.values()) {
      const plan = planned.find((p) => p.name === phase.name);
      expect(phase.kind, String(phase.name)).toBe(plan?.kind);
      if (plan?.kind !== "engineer") expect(phase.owner, String(phase.name)).toBe(plan?.owner);
    }
  });
});

describe("ds_landing paths", () => {
  it("stops at preflight, before any agent, when Strapi does not answer", async () => {
    const { names, error, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      site: fakeSite({ strapiUp: false }).site,
    });
    expect(error).toBeInstanceOf(BlockedError);
    expect((error as Error).message).toContain("Strapi isn't running at http://cms.test");
    expect(names).toEqual(["request", "preflight"]);
    expect(members.ds_planner.asked).toEqual([]);
  });

  it("builds the page without its missing components, documents them, and says so", async () => {
    const { result, names } = await runScenario(SCENARIOS["missing components"] as Scenario);
    expect(result?.accepted).toBe(true);
    expect(names.indexOf("document_missing")).toBe(names.indexOf("spec") + 1);
    const doc = readFileSync(join(dir, MISSING_FILE), "utf8");
    expect(doc).toContain("# Missing components: dia-dos-pais");
    expect(doc).toContain("## faq\n\n- **What it is:** the faq");
    expect((await lastCommit()).files).toContain(MISSING_FILE);
    expect(result?.note).toBe(
      `Built without 1 missing component(s): \`faq\`. Each is written up as a ds_component request in \`${MISSING_FILE}\`.`,
    );
  });

  it("writes no MISSING-COMPONENTS.md and no note when nothing is missing", async () => {
    const { result } = await runScenario(SCENARIOS["all green"] as Scenario);
    expect(existsSync(join(dir, MISSING_FILE))).toBe(false);
    expect(result?.note).toBeUndefined();
  });

  it("sends a plan back when a missing item is only a name", async () => {
    const { members } = await runScenario(SCENARIOS["missing components"] as Scenario, {
      plans: [{ missing_components: [{ name: "faq" }] }, {}],
    });
    expect(members.ds_planner.asked[1]).toContain("has no purpose, placement, evidence");
  });

  it("names the missing components even when the run is not accepted", async () => {
    const { result } = await runScenario({
      ...(SCENARIOS["checks always red"] as Scenario),
      missing: ["faq"],
    });
    expect(result?.accepted).toBe(false);
    expect(result?.note).toContain("`faq`");
  });

  it("sends a plan with an unregistered section back to the planner", async () => {
    const unregistered = [...SECTIONS, "portinari-sections.pricing-table"].map((uid) => ({ uid }));
    const { result, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      plans: [{ sections: unregistered }, {}],
    });
    expect(result?.accepted).toBe(true);
    expect(members.ds_planner.asked).toHaveLength(2);
    expect(members.ds_planner.asked[1]).toContain("portinari-sections.pricing-table");
  });

  it("sends a build whose zone lacks a planned section back to the builder", async () => {
    const { result, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      builderReplies: [builder({ zone: [SECTIONS[0] as string] }), builder()],
    });
    expect(result?.accepted).toBe(true);
    expect(members.ds_builder.asked[1]).toContain("portinari-sections.manifesto");
  });

  it("waits for Strapi to serve the single type before the content editor writes", async () => {
    const fake = fakeSite();
    const { names } = await runScenario(SCENARIOS["all green"] as Scenario, { site: fake.site });
    expect(fake.calls).toContain(`serves /api/${SLUG}`);
    expect(names.indexOf("strapi_ready")).toBe(names.indexOf("content") - 1);
  });

  it("sends a Strapi that is up but never serves the type back to the builder, then waits again", async () => {
    const { result, names, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      site: fakeSite({ serves: [false, true] }).site,
    });
    expect(result?.accepted).toBe(true);
    expect(names).toContain("strapi_ready");
    expect(names).toContain("repair_1");
    expect(names).toContain("strapi_ready_retry_1");
    // the content editor wrote once, after Strapi served
    expect(members.content_editor.asked).toHaveLength(1);
  });

  it("gives up when Strapi never loads the type in any round, naming the error", async () => {
    const { result, names, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      site: fakeSite({ serves: [false] }).site,
    });
    expect(result?.accepted).toBe(false);
    expect(result?.reason).toContain(`is up but never served /api/${SLUG}`);
    expect(names).toContain("repair_3");
    expect(members.content_editor.asked).toEqual([]);
    expect(names).not.toContain("commit");
  });

  it("needs the engineer when Strapi itself stops answering while it loads the type", async () => {
    const { error, names, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      site: fakeSite({ serves: [false], strapiGoesDown: true }).site,
    });
    expect(error).toBeInstanceOf(BlockedError);
    expect((error as Error).message).toContain("stopped answering");
    expect(names).not.toContain("repair_1");
    expect(members.content_editor.asked).toEqual([]);
  });

  it("sends published content back to the content editor in the same phase", async () => {
    const { result, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      contentReplies: [content({ content_status: "published" }), content()],
    });
    expect(result?.accepted).toBe(true);
    expect(members.content_editor.asked).toHaveLength(2);
    expect(members.content_editor.asked[1]).toContain("unpublish");
  });

  it("QA opens the draft preview and never sees the preview secret", async () => {
    const { members } = await runScenario(SCENARIOS["all green"] as Scenario);
    const ask = members.ds_qa.asked[0] ?? "";
    expect(ask).toContain(
      "http://site.test/api/preview?secret=<PREVIEW_SECRET from next/.env>&url=/dia-dos-pais&status=draft",
    );
  });

  it("a QA failure goes to the builder, then the checks, Strapi and the content editor again", async () => {
    const { names, result, members } = await runScenario(SCENARIOS["qa fails once"] as Scenario);
    expect(result?.accepted).toBe(true);
    expect(names.slice(names.indexOf("qa_1"))).toEqual([
      "qa_1",
      "fix_qa",
      "verify_qa",
      "strapi_ready_qa",
      "content_qa",
      "qa_2",
      "commit_message",
      "commit",
    ]);
    expect(members.content_editor.asked[1]).toContain("the manifesto overflows");
  });

  it("QA can't pass a page whose browser console logged an error: the fix round takes it", async () => {
    /** What the Playwright MCP writes when the page errors during this check */
    const browserError = () => {
      const start = Date.now();
      const stamp = new Date(start).toISOString().replace(/[:.]/g, "-");
      put(
        `${PLAYWRIGHT_OUTPUT}/console-${stamp}.log`,
        `[       5ms] [ERROR] Error: Route "/${SLUG}": Next.js encountered uncached data during prerendering.\n`,
      );
    };
    const urls = { checked_urls: ["http://site.test/dia-dos-pais"] };
    const { names, result, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      qaReplies: [
        () => {
          browserError();
          return envelopeText({ status: "success", passed: true, ...urls });
        },
        envelopeText({
          status: "success",
          passed: false,
          ...urls,
          problems: [
            { where: "published view", problem: "console: uncached data during prerendering" },
          ],
        }),
        envelopeText({ status: "success", passed: true, ...urls }),
      ],
    });
    expect(result?.accepted).toBe(true);
    expect(members.ds_qa.asked[1]).toContain("console error");
    expect(names.slice(names.indexOf("qa_1"))).toEqual([
      "qa_1",
      "fix_qa",
      "verify_qa",
      "strapi_ready_qa",
      "content_qa",
      "qa_2",
      "commit_message",
      "commit",
    ]);
  });

  it("QA holds the page to the design guide: its reference page, and every checklist item", async () => {
    put(
      TEST_DESIGN_GUIDE.path,
      `${TEST_DESIGN_GUIDE.text}\n## Design QA checklist\n\n1. Opens with a hero.\n2. Closes with the CTA band.\n`,
    );
    await git.run(["commit", "-q", "-am", "a checklist"]);
    const checked = (design_checks: unknown[]) => () =>
      envelopeText({ status: "success", passed: true, checked_urls: ["x"], design_checks });
    const { result, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      qaReplies: [
        checked([{ item: 1, passed: true }]),
        checked([
          { item: 1, passed: true },
          { item: 2, passed: true },
        ]),
      ],
    });
    expect(result?.accepted).toBe(true);
    expect(members.ds_qa.asked[0]).toContain(
      "http://site.test/lancamentos (the design guide's reference page",
    );
    expect(members.ds_qa.asked[1]).toContain("lacks item(s) 2");
  });

  it("QA is told to read the published view's console too", async () => {
    const { members } = await runScenario(SCENARIOS["all green"] as Scenario);
    expect(members.ds_qa.asked[0]).toContain("http://site.test/dia-dos-pais (published view");
    expect(members.ds_qa.asked[0]).toContain("any other console error there is not");
  });

  describe("planning", () => {
    it("the planner gets the workspace's brief, written by its script before the plan", async () => {
      put(
        ".factory/planning-brief.mjs",
        'const { FACTORY_WORKFLOW: w, FACTORY_REQUEST: r } = process.env;\nconsole.log("# Brief (" + w + "): " + r);\n',
      );
      const { names, members, recorder } = await runScenario(SCENARIOS["all green"] as Scenario);
      expect(names.slice(0, 4)).toEqual(["request", "preflight", "brief", "plan"]);
      const ask = members.ds_planner.asked[0] ?? "";
      const path = /\S+\/context_handoff\/brief\.md/.exec(ask)?.[0] ?? "";
      expect(path).not.toBe("");
      const brief = readFileSync(path, "utf8");
      // The workspace's own brief, then the project's design guide, whole
      expect(brief.startsWith("# Brief (landing): a Father's Day page like the screenshot\n")).toBe(
        true,
      );
      expect(brief).toContain("## Design guide (`DESIGN/DESIGN.md`)");
      expect(brief.trimEnd().endsWith(TEST_DESIGN_GUIDE.text.trim())).toBe(true);
      expect(JSON.stringify(recorder.events.filter((e) => e.name === "brief"))).toContain("KB");
    });

    it("a brief that fails still hands the planner the design guide, and the run goes on", async () => {
      put(".factory/planning-brief.mjs", "process.exit(3);\n");
      const { result, members } = await runScenario(SCENARIOS["all green"] as Scenario);
      expect(result?.accepted).toBe(true);
      const ask = members.ds_planner.asked[0] ?? "";
      const path = /\S+\/context_handoff\/brief\.md/.exec(ask)?.[0] ?? "";
      const brief = readFileSync(path, "utf8");
      expect(brief.startsWith("## Design guide (`DESIGN/DESIGN.md`)")).toBe(true);
      expect(brief).toContain("# Test design guide");
    });

    it("every role is pointed at the design guide", async () => {
      const { members } = await runScenario(SCENARIOS["all green"] as Scenario);
      for (const role of ["ds_planner", "ds_builder", "ds_reviewer", "ds_qa"] as const) {
        expect(members[role].asked[0]).toContain("DESIGN/DESIGN.md");
      }
    });

    it("stops at preflight, before any agent, when the workspace has no design guide", async () => {
      rmSync(join(dir, TEST_DESIGN_GUIDE.path));
      const { names, error } = await runScenario(SCENARIOS["all green"] as Scenario);
      expect(names).toEqual(["request", "preflight"]);
      expect(error).toBeInstanceOf(BlockedError);
      expect(String(error)).toContain("DESIGN/DESIGN.md doesn't exist");
    });

    it("the factory, not the planner, copies the plan into specs/, next to an older spec", async () => {
      put(`specs/abc12345_${SLUG}.md`, "# an older plan\n");
      await git.run(["add", "--", "specs"]);
      await git.run(["commit", "-q", "-m", "an older run"]);
      await runScenario(SCENARIOS["all green"] as Scenario);
      expect(readFileSync(join(dir, `specs/abc12345_${SLUG}_v2.md`), "utf8")).toBe(
        "# Plan: dia dos pais\n",
      );
      expect(readFileSync(join(dir, `specs/abc12345_${SLUG}.md`), "utf8")).toBe(
        "# an older plan\n",
      );
      expect((await lastCommit()).files).toContain(`specs/abc12345_${SLUG}_v2.md`);
    });
  });

  describe("verdict", () => {
    /** `${NAME}` as it reads in catalog.ts's source */
    const ref = (name: string) => ["$", "{", name, "}"].join("");
    /** launchpad's catalog: the registered sections, and /lancamentos's page-only ones */
    function catalog(): void {
      put(
        CATALOG,
        [
          "const C = 'components/portinari';",
          "const LANCAMENTOS = 'app/(portinari)/lancamentos/_sections';",
          "export const CATALOG: CatalogEntry[] = [",
          "  {",
          "    slug: 'cta-band',",
          "    category: 'sections',",
          `    file: \`${ref("C")}/sections/cta-band.tsx\`,`,
          "    strapi: 'portinari-sections.cta-band',",
          "    summary: 'Closing band.',",
          "  },",
          "  {",
          "    slug: 'lancamentos-hero',",
          "    category: 'sections',",
          `    file: \`${ref("LANCAMENTOS")}/hero.tsx\`,`,
          "    pageOnly: true,",
          "    summary: 'Full-height opening (/lancamentos only).',",
          "  },",
          "  {",
          "    slug: 'lancamentos-comparison',",
          "    category: 'sections',",
          `    file: \`${ref("LANCAMENTOS")}/comparison.tsx\`,`,
          "    pageOnly: true,",
          "    summary: 'Specification table (/lancamentos only).',",
          "  },",
          "];",
          "",
        ].join("\n"),
      );
    }
    const SPEC = `specs/abc12345_${SLUG}.md`;

    it("an unclear request stops before anything is built, with the planner's question", async () => {
      const question =
        "Which page should use the design system's sections: a new landing, or /lancamentos?";
      const { names, error, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
        plans: [{ verdict: "unclear", question, slug: "", title: "", sections: [] }],
      });
      expect(error).toBeInstanceOf(BlockedError);
      expect((error as Error).message).toContain(question);
      expect(names.at(-1)).toBe("verdict");
      expect(members.ds_builder.asked).toHaveLength(0);
      expect(existsSync(join(dir, SPEC))).toBe(false);
    });

    it("an unclear verdict without a question goes back to the planner", async () => {
      const { members } = await runScenario(SCENARIOS["all green"] as Scenario, {
        plans: [
          { verdict: "unclear", slug: "", title: "", sections: [] },
          { verdict: "unclear", question: "Which page?", slug: "", title: "", sections: [] },
        ],
      });
      expect(members.ds_planner.asked).toHaveLength(2);
      expect(members.ds_planner.asked[1]).toContain("`question` is empty");
    });

    it("builds a new section before the page, and commits both", async () => {
      const { names, result, members } = await runScenario(SCENARIOS["new section"] as Scenario);
      expect(result?.accepted).toBe(true);
      expect(names.indexOf("build_sections")).toBe(names.indexOf("build") - 1);
      const ask = members.ds_builder.asked[0] ?? "";
      expect(ask).toContain("landing_sections");
      expect(ask).toContain("sections_to_build");
      expect(ask).toContain(FAQ);
      const { files } = await lastCommit();
      expect(files).toContain("strapi/src/components/portinari-sections/faq.json");
      expect(files).toContain("next/components/portinari/sections/faq.md");
      expect(files).toContain(`${landingDir(SLUG)}/page.tsx`);
    });

    it("adopts a page-only section, then QA opens the page it came from and its catalog page", async () => {
      catalog();
      const opening = {
        uid: "portinari-sections.opening",
        source: "adopt",
        adopt_from: "lancamentos-hero",
        spec: "the /lancamentos hero, with its photo, title and links as fields",
      };
      const sections = [opening, ...SECTIONS.slice(1).map((uid) => ({ uid }))];
      const { result, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
        plans: [{ sections }],
        builderReplies: [
          // The adoption replaces the page-only entry in the catalog
          sectionBuilder({ uid: opening.uid, catalog: "export const CATALOG = [];\n" }),
          builder({ zone: sections.map((x) => x.uid) }),
        ],
      });
      expect(result?.accepted).toBe(true);
      const qa = members.ds_qa.asked[0] ?? "";
      expect(qa).toContain(
        "http://site.test/lancamentos (this run adopted sections from this page",
      );
      expect(qa).toContain(
        "http://site.test/design-system/opening (the adopted section's catalog page",
      );
    });

    it("an adopted section still listed as page-only goes back to the builder in the same phase", async () => {
      catalog();
      const opening = {
        uid: "portinari-sections.opening",
        source: "adopt",
        adopt_from: "lancamentos-hero",
        spec: "the hero",
      };
      const sections = [opening, ...SECTIONS.slice(1).map((uid) => ({ uid }))];
      const { members } = await runScenario(SCENARIOS["all green"] as Scenario, {
        plans: [{ sections }],
        builderReplies: [
          sectionBuilder({ uid: opening.uid }),
          sectionBuilder({ uid: opening.uid, catalog: "export const CATALOG = [];\n" }),
          builder({ zone: sections.map((x) => x.uid) }),
        ],
      });
      expect(members.ds_builder.asked[1]).toContain("still lists lancamentos-hero as pageOnly");
    });

    it("a section built without its doc goes back to the builder in the same phase", async () => {
      const faq = { uid: FAQ, source: "new", spec: "items: question, answer" };
      const { result, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
        plans: [sectionPlan(faq)],
        builderReplies: [
          sectionBuilder({ documented: false }),
          sectionBuilder(),
          builder({ zone: WITH_FAQ }),
        ],
      });
      expect(result?.accepted).toBe(true);
      expect(members.ds_builder.asked[1]).toContain("faq.md");
    });

    it("an adoption from a section that isn't page-only goes back to the planner", async () => {
      catalog();
      const { members } = await runScenario(SCENARIOS["all green"] as Scenario, {
        plans: [
          {
            sections: [
              {
                uid: "portinari-sections.opening",
                source: "adopt",
                adopt_from: "cta-band",
                spec: "x",
              },
              ...SECTIONS.slice(1).map((uid) => ({ uid })),
            ],
          },
          {},
        ],
      });
      expect(members.ds_planner.asked).toHaveLength(2);
      expect(members.ds_planner.asked[1]).toContain('"cta-band" is not a page-only entry');
    });

    it("a page that breaks the design guide's anatomy goes back to the planner", async () => {
      const { result, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
        plans: [{ sections: [{ uid: "portinari-sections.manifesto" }] }, {}],
      });
      expect(result?.accepted).toBe(true);
      expect(members.ds_planner.asked[1]).toContain("opens a landing with a hero");
      expect(members.ds_planner.asked[1]).toContain("closes a landing with a cta-band");
      expect(members.ds_planner.asked[1]).toContain("asks for at least 3");
    });

    it("a carousel not built on the design guide's carousel goes back to the planner", async () => {
      const sections = SECTIONS.map((uid) => ({ uid }));
      sections[1] = {
        uid: "portinari-sections.manifesto",
        content: "e um carrossel de ambientes",
        uses: ["carousel"],
      } as never;
      const { members } = await runScenario(SCENARIOS["all green"] as Scenario, {
        plans: [{ sections }, {}],
      });
      expect(members.ds_planner.asked[1]).toContain(
        "the design guide's carousel is swiper-carousel",
      );
    });

    it("a slug that is already a route goes back to the planner, pointing at replaces", async () => {
      put("next/app/(portinari)/lancamentos/page.tsx", "export default function Page() {}\n");
      const { members } = await runScenario(SCENARIOS["all green"] as Scenario, {
        plans: [{ slug: "lancamentos" }, {}],
      });
      expect(members.ds_planner.asked[1]).toContain('set replaces: "lancamentos"');
    });
  });

  it("commits nothing when QA never passes", async () => {
    const before = (await git.run(["rev-parse", "HEAD"])).stdout.trim();
    const { result } = await runScenario(SCENARIOS["qa always fails"] as Scenario);
    expect(result?.accepted).toBe(false);
    expect(result?.reason).toContain("the browser check still found blocking problems");
    expect((await git.run(["rev-parse", "HEAD"])).stdout.trim()).toBe(before);
  });

  it("commits nothing when the checks stay red", async () => {
    const { result, names } = await runScenario(SCENARIOS["checks always red"] as Scenario);
    expect(result?.accepted).toBe(false);
    expect(names).not.toContain("content");
  });

  it("the commit names the draft it was checked against", async () => {
    const { members } = await runScenario(SCENARIOS["all green"] as Scenario);
    expect(members.committer.asked[0]).toContain("landing /dia-dos-pais (draft doc123)");
  });
});
