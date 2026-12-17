import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adwById, remainingPlanned } from "../adw-catalog.ts";
import { loadConfig } from "../config.ts";
import {
  CATALOG,
  CATALOG_DEMOS,
  SECTION_REGISTRY,
  sectionComponentPath,
} from "../design-system-gates.ts";
import type { DevServers } from "../dev-servers.ts";
import { BlockedError } from "../errors.ts";
import { NodeGit } from "../git.ts";
import type { MemberLike } from "../member-pool.ts";
import type { MemoryReader } from "../memory-guard.ts";
import type { QualityResult } from "../quality.ts";
import { CancelledError, type Run } from "../runner.ts";
import {
  envelopeText,
  fakeSite,
  initRepo,
  makeRun,
  reply,
  scriptedMember,
  TEST_DESIGN_GUIDE,
} from "../test-support.ts";
import { dsComponent } from "./ds-component.ts";
import type { AdwEnv } from "./types.ts";

const CONFIG = loadConfig("design-system");
const SPEC = adwById("ds_component");
const SLUG = "quote-band";
const GENERATED = "strapi/types/generated/components.d.ts";

let dir: string;
let git: NodeGit;

function put(path: string, text: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-ds-component-"));
  git = await initRepo(dir);
  put(GENERATED, "export {};\n");
  put(CATALOG_DEMOS, "export const DEMOS = {\n};\n");
  put(TEST_DESIGN_GUIDE.path, TEST_DESIGN_GUIDE.text);
  await git.run(["add", "--", GENERATED, CATALOG_DEMOS, TEST_DESIGN_GUIDE.path]);
  await git.run(["commit", "-q", "-m", "launchpad"]);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Scenario {
  /** One verdict per verify phase, the last repeating */
  checks: boolean[];
  reviews: boolean[];
  qa: boolean[];
}

const SCENARIOS: Record<string, Scenario> = {
  "all green": { checks: [true], reviews: [true], qa: [true] },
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
        output_tail: passed ? "" : "quote-band.tsx(3,7): error TS2322",
      },
    ],
    failures: passed ? [] : ["typecheck: exited 2\nquote-band.tsx(3,7): error TS2322"],
    artifacts: ["typecheck.log"],
  };
}

const pick = (list: boolean[], i: number) => list[Math.min(i, list.length - 1)] ?? true;

/** The planner writes its plan where the run hands off, and the spec copy. */
function planner(run: () => Run, extra: Record<string, unknown> = {}) {
  return () => {
    const handoff = run().contextHandoffDir;
    mkdirSync(handoff, { recursive: true });
    writeFileSync(join(handoff, "plan.md"), "# Plan: quote band\n");
    return envelopeText({
      status: "success",
      summary: "a quote band section",
      mode: "create",
      component: SLUG,
      kind: "section",
      strapi_uids: [`site-sections.${SLUG}`],
      reuse: [{ component: "cta-band", used: false, reason: "no quote layout" }],
      artifacts: [join(handoff, "plan.md")],
      ...extra,
    });
  };
}

let edits = 0;
/** The builder leaves the component with its doc, demo and catalog entry. */
function builder(opts: { documented?: boolean; wired?: boolean; catalog?: string } = {}) {
  return () => {
    const base = `next/components/site/sections/${SLUG}`;
    put(`${base}.tsx`, `export const QuoteBand = () => null; // ${++edits}\n`);
    if (opts.wired !== false) {
      put(
        SECTION_REGISTRY,
        `export const SECTIONS = {\n  'site-sections.${SLUG}': { populate, render },\n};\n`,
      );
      put(sectionComponentPath(`site-sections.${SLUG}`), "{}\n");
    }
    if (opts.catalog) put(CATALOG, opts.catalog);
    if (opts.documented !== false) {
      put(`${base}.md`, "# QuoteBand\n");
      put(`${base}.demo.tsx`, "export default function Demo() { return null; }\n");
      put(CATALOG_DEMOS, `export const DEMOS = {\n  '${SLUG}': () => import('./x'),\n};\n`);
    }
    return envelopeText({
      status: "success",
      summary: "built the quote band",
      changed_files: [`${base}.tsx`],
      commit_message: "ignored: the committer writes the message",
    });
  };
}

async function runScenario(
  scenario: Scenario,
  opts: {
    site?: DevServers;
    plannerReplies?: (run: () => Run) => ReturnType<typeof planner>[];
    builderReplies?: ReturnType<typeof builder>[];
    committer?: MemberLike & { asked: string[] };
    memory?: MemoryReader;
    qaReplies?: ReturnType<typeof builder>[];
  } = {},
) {
  let review = 0;
  let qaIndex = 0;
  let verify = 0;
  let theRun: Run | undefined;
  const currentRun = () => theRun as Run;
  const members = {
    ds_planner: scriptedMember(
      "ds_planner",
      opts.plannerReplies?.(currentRun) ?? [planner(currentRun)],
    ),
    ds_builder: scriptedMember("ds_builder", opts.builderReplies ?? [builder()]),
    ds_reviewer: scriptedMember("ds_reviewer", [
      () =>
        envelopeText(
          pick(scenario.reviews, review++)
            ? { status: "success", approved: true, findings: [] }
            : { status: "success", approved: false, blocking: ["the doc has no Strapi section"] },
        ),
    ]),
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
                  problems: [{ where: "375px", problem: "the quote overflows the viewport" }],
                },
          ),
      ],
    ),
    committer:
      opts.committer ??
      scriptedMember("committer", [
        envelopeText({ status: "success", commit_message: "feat(site): add the quote band" }),
      ]),
  };
  const { run, recorder } = makeRun({ dir, git, members, adw: "ds_component", config: CONFIG });
  theRun = run;
  const next = async () => quality(pick(scenario.checks, verify++));
  const env: AdwEnv = {
    run,
    quality: { runTests: next, runQuality: next },
    changes: {
      capture: async () => {
        throw new Error("ds_component never captures a change set");
      },
    },
    git: { rev: async () => "a".repeat(40) },
    site: opts.site ?? fakeSite().site,
    memory: opts.memory,
  };
  let error: unknown;
  let result: Awaited<ReturnType<typeof dsComponent>> | undefined;
  try {
    result = await dsComponent(env, { prompt: "a quote band like the screenshot" });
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

describe("ds_component conforms to its catalog plan", () => {
  const planned = SPEC?.plannedPhases ?? [];
  const plannedNames = planned.map((p) => p.name);

  it("the all-green run is exactly the plan's certain phases, and is committed once", async () => {
    const { names, result, error } = await runScenario(SCENARIOS["all green"] as Scenario);
    expect(error).toBeUndefined();
    expect(result).toEqual({ accepted: true });
    expect(names).toEqual(planned.filter((p) => !p.optional).map((p) => p.name));
    const commit = await lastCommit();
    expect(commit.subject).toBe("feat(site): add the quote band");
    expect(commit.files.sort()).toEqual([
      CATALOG_DEMOS,
      "next/components/site/sections/quote-band.demo.tsx",
      "next/components/site/sections/quote-band.md",
      "next/components/site/sections/quote-band.tsx",
      SECTION_REGISTRY,
      "specs/abc12345_quote-band.md",
      sectionComponentPath(`site-sections.${SLUG}`),
    ]);
  });

  // Runs every scenario in turn: seconds of work, past vitest's 5 s default on a loaded machine
  it("every scenario runs an ordered subsequence of the plan, and together they reach all of it", async () => {
    const reached = new Set<string>();
    for (const scenario of Object.values(SCENARIOS)) {
      const { names: all } = await runScenario(scenario);
      // Every scenario starts from a workspace that doesn't have the section yet
      for (const file of [SECTION_REGISTRY, sectionComponentPath(`site-sections.${SLUG}`)]) {
        rmSync(join(dir, file), { force: true });
      }
      await git.run(["add", "-A", "--", "next", "strapi"]);
      await git.run(["commit", "-q", "--allow-empty", "-m", "reset"]);
      // The first round is the plan; a repair round re-runs the loop as <phase>_retry_<n>
      const repair = all.indexOf("repair_1");
      const names = repair === -1 ? all : all.slice(0, repair + 1);
      expect(isOrderedSubsequence(names, plannedNames), names.join(" > ")).toBe(true);
      // what is still to come is always what the plan says can come next
      expect(remainingPlanned(planned, names).every((p) => plannedNames.includes(p.name))).toBe(
        true,
      );
      for (const name of names) reached.add(name);
    }
    // branch and push run only in a launchpad clone: "in launchpad" covers them
    const launchpadOnly = ["branch", "push"];
    expect([...reached].sort()).toEqual(
      plannedNames.filter((n) => !launchpadOnly.includes(n)).sort(),
    );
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

describe("ds_component in launchpad", () => {
  /** A bare remote named like the launchpad's repository, with production at HEAD */
  async function launchpadRemote(): Promise<string> {
    const remote = join(dir, ".factory", "remote", "UrakFerraz", "next-strapi-launchpad.git");
    mkdirSync(remote, { recursive: true });
    await new NodeGit(remote).run(["init", "-q", "--bare"]);
    await git.run(["remote", "add", "origin", remote]);
    await git.run(["push", "-q", "origin", "HEAD:refs/heads/production"]);
    return remote;
  }

  it("works on aos/<run> cut from production, and pushes it once the work is committed", async () => {
    const remote = await launchpadRemote();
    const { names, result, error } = await runScenario(SCENARIOS["all green"] as Scenario);
    expect(error).toBeUndefined();
    expect(names[1]).toBe("branch");
    expect(names.at(-1)).toBe("push");
    const pushed = (
      await new NodeGit(remote).run(["rev-parse", "refs/heads/aos/abc12345"])
    ).stdout.trim();
    expect(pushed).toBe((await git.run(["rev-parse", "HEAD"])).stdout.trim());
    expect((await git.run(["branch", "--show-current"])).stdout.trim()).toBe("aos/abc12345");
    expect(result?.note).toContain("aos/abc12345");
    expect(result?.outputs).toEqual({ branch: "aos/abc12345" });
  });
});

describe("ds_component paths", () => {
  it("stops at preflight, before any agent, when the site does not answer", async () => {
    const { names, error, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      site: fakeSite({ nextUp: false }).site,
    });
    expect(error).toBeInstanceOf(BlockedError);
    expect(String(error)).toContain("yarn dev");
    expect(names).toEqual(["request", "preflight"]);
    expect(members.ds_planner.asked).toHaveLength(0);
  });

  it("stops at preflight, before any agent, when memory is short, and names the biggest processes", async () => {
    const memory: MemoryReader = {
      read: () => ({ headroomMb: 2000, stallPercent: 0 }),
      largest: () => [{ name: "next-server", mb: 700 }],
    };
    const { names, error, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      memory,
    });
    expect(error).toBeInstanceOf(BlockedError);
    expect(String(error)).toContain("only 2000 MB");
    expect(String(error)).toContain("next-server 700 MB");
    expect(names).toEqual(["request", "preflight"]);
    expect(members.ds_planner.asked).toHaveLength(0);
  });

  it("runs when memory is enough", async () => {
    const memory: MemoryReader = {
      read: () => ({ headroomMb: 20_000, stallPercent: 0 }),
      largest: () => [],
    };
    const { error } = await runScenario(SCENARIOS["all green"] as Scenario, { memory });
    expect(error).toBeUndefined();
  });

  it("tells a server that listens but never answers apart from one that isn't running", async () => {
    const { error, names } = await runScenario(SCENARIOS["all green"] as Scenario, {
      site: fakeSite({ nextSlow: true }).site,
    });
    expect(error).toBeInstanceOf(BlockedError);
    expect(String(error)).toContain("accepts connections but never answered");
    expect(names).toEqual(["request", "preflight"]);
  });

  it("checks the page QA opens, which the locale proxy leaves alone", async () => {
    const { site, calls } = fakeSite();
    await runScenario(SCENARIOS["all green"] as Scenario, { site });
    expect(calls[0]).toBe("http://site.test/design-system");
  });

  it("does not need Strapi to be up", async () => {
    const { result } = await runScenario(SCENARIOS["all green"] as Scenario, {
      site: fakeSite({ strapiUp: false }).site,
    });
    expect(result?.accepted).toBe(true);
  });

  it("sends a plan that weighed no existing component back to the planner", async () => {
    const { members, result } = await runScenario(SCENARIOS["all green"] as Scenario, {
      plannerReplies: (run) => [planner(run, { reuse: [] }), planner(run)],
    });
    expect(members.ds_planner.asked).toHaveLength(2);
    expect(members.ds_planner.asked[1]).toContain("reuse");
    expect(result?.accepted).toBe(true);
  });

  it("sends a plan whose slug the catalog already has back to the planner", async () => {
    put(
      "next/components/site/catalog.ts",
      `export const CATALOG = [\n  {\n    slug: '${SLUG}',\n    file: 'components/site/sections/${SLUG}.tsx',\n  },\n];\n`,
    );
    const { members, result } = await runScenario(SCENARIOS["all green"] as Scenario, {
      plannerReplies: (run) => [planner(run), planner(run, { mode: "adopt" })],
    });
    expect(members.ds_planner.asked).toHaveLength(2);
    expect(members.ds_planner.asked[1]).toContain("catalog");
    expect(result?.accepted).toBe(true);
  });

  it("an unclear request stops before anything is built, with the planner's question", async () => {
    const question = "Which component: a section for a page, or a primitive like a button?";
    const { names, error, members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      plannerReplies: (run) => [
        planner(run, { verdict: "unclear", question, component: "", strapi_uids: [] }),
      ],
    });
    expect(error).toBeInstanceOf(BlockedError);
    expect((error as Error).message).toContain(question);
    expect(names.at(-1)).toBe("verdict");
    expect(members.ds_builder.asked).toHaveLength(0);
  });

  it("an unclear verdict without a question goes back to the planner", async () => {
    const { members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      plannerReplies: (run) => [
        planner(run, { verdict: "unclear", component: "", strapi_uids: [] }),
        planner(run, {
          verdict: "unclear",
          question: "Which component?",
          component: "",
          strapi_uids: [],
        }),
      ],
    });
    expect(members.ds_planner.asked).toHaveLength(2);
    expect(members.ds_planner.asked[1]).toContain("`question` is empty");
  });

  it("sends a carousel not built on the guide's carousel back to the planner", async () => {
    const { members, result } = await runScenario(SCENARIOS["all green"] as Scenario, {
      plannerReplies: (run) => [
        planner(run, { spec: "a carousel of quotes" }),
        planner(run, {
          spec: "a carousel of quotes",
          reuse: [{ component: "swiper-carousel", used: true, reason: "the guide's carousel" }],
        }),
      ],
    });
    expect(members.ds_planner.asked).toHaveLength(2);
    expect(members.ds_planner.asked[1]).toContain("swiper-carousel");
    expect(result?.accepted).toBe(true);
  });

  it("sends a section without its registry entry and Strapi component back to the builder", async () => {
    const { members, result } = await runScenario(SCENARIOS["all green"] as Scenario, {
      builderReplies: [builder({ wired: false }), builder()],
    });
    expect(members.ds_builder.asked).toHaveLength(2);
    expect(members.ds_builder.asked[1]).toContain(`no entry in ${SECTION_REGISTRY}`);
    expect(members.ds_builder.asked[1]).toContain("quote-band.json does not exist");
    expect(result?.accepted).toBe(true);
  });

  it("sends an adopted page-only section that is still page-only back to the builder", async () => {
    put(
      CATALOG,
      "export const CATALOG = [\n  {\n    slug: 'quote-page',\n    file: 'app/(site)/quote/_sections/band.tsx',\n    pageOnly: true,\n  },\n];\n",
    );
    const registered =
      "export const CATALOG = [\n  {\n    slug: 'quote-band',\n    file: 'components/site/sections/quote-band.tsx',\n    strapi: 'site-sections.quote-band',\n  },\n];\n";
    const { members, result } = await runScenario(SCENARIOS["all green"] as Scenario, {
      plannerReplies: (run) => [planner(run, { mode: "adopt", adopt_from: "quote-page" })],
      builderReplies: [builder(), builder({ catalog: registered })],
    });
    expect(members.ds_builder.asked).toHaveLength(2);
    expect(members.ds_builder.asked[1]).toContain("still lists quote-page as pageOnly");
    expect(result?.accepted).toBe(true);
  });

  it("holds a primitive only to its doc and demo", async () => {
    const { members, result } = await runScenario(SCENARIOS["all green"] as Scenario, {
      plannerReplies: (run) => [planner(run, { kind: "primitive", strapi_uids: [] })],
      builderReplies: [builder({ wired: false })],
    });
    expect(members.ds_builder.asked).toHaveLength(1);
    expect(result?.accepted).toBe(true);
  });

  it("sends an undocumented component back to the builder in the same phase", async () => {
    const { members, names } = await runScenario(SCENARIOS["all green"] as Scenario, {
      builderReplies: [builder({ documented: false }), builder()],
    });
    expect(members.ds_builder.asked[1]).toContain("quote-band.md");
    expect(members.ds_builder.asked[1]).toContain("/design-system/quote-band is a 404");
    expect(names.filter((n) => n === "build")).toHaveLength(1);
  });

  it("a QA failure goes to the builder once, then the checks and the browser run again", async () => {
    const { names, result, members } = await runScenario(SCENARIOS["qa fails once"] as Scenario);
    expect(names.slice(-6)).toEqual([
      "qa_1",
      "fix_qa",
      "verify_qa",
      "qa_2",
      "commit_message",
      "commit",
    ]);
    expect(members.ds_builder.asked.at(-1)).toContain("the quote overflows the viewport");
    expect(result?.accepted).toBe(true);
  });

  it("QA sees the component's catalog page", async () => {
    const { members } = await runScenario(SCENARIOS["all green"] as Scenario);
    expect(members.ds_qa.asked[0]).toContain("- http://site.test/design-system/quote-band");
  });

  it("QA compares a section with the guide's reference page, and a primitive with nothing", async () => {
    const section = await runScenario(SCENARIOS["all green"] as Scenario);
    expect(section.members.ds_qa.asked[0]).toContain(
      "- http://site.test/exemplo (the design guide's reference page",
    );
    const primitive = await runScenario(SCENARIOS["all green"] as Scenario, {
      plannerReplies: (run) => [planner(run, { kind: "primitive", strapi_uids: [] })],
      builderReplies: [builder({ wired: false })],
    });
    expect(primitive.members.ds_qa.asked[0]).not.toContain("/exemplo");
  });

  it("QA also opens the page a component was adopted from, once, as it was before", async () => {
    put(
      CATALOG,
      "export const CATALOG = [\n  {\n    slug: 'exemplo-band',\n    file: 'app/(site)/exemplo/_sections/band.tsx',\n    pageOnly: true,\n  },\n  {\n    slug: 'principal-gallery',\n    file: 'app/(site)/principal/_sections/gallery.tsx',\n    pageOnly: true,\n  },\n];\n",
    );
    const registered =
      "export const CATALOG = [\n  {\n    slug: 'quote-band',\n    file: 'components/site/sections/quote-band.tsx',\n    strapi: 'site-sections.quote-band',\n  },\n];\n";
    const { members } = await runScenario(SCENARIOS["all green"] as Scenario, {
      plannerReplies: (run) => [planner(run, { mode: "adopt", adopt_from: "exemplo-band" })],
      builderReplies: [builder({ catalog: registered })],
    });
    const ask = members.ds_qa.asked[0] ?? "";
    expect(ask).toContain("- http://site.test/exemplo (this run adopted the component");
    expect(ask).toContain("it is also the design guide's reference page");
    expect(ask.match(/http:\/\/site\.test\/exemplo /g)).toHaveLength(1);
    expect(ask).not.toContain("/principal");
  });

  describe("with a guide that has a checklist", () => {
    const GUIDE = `---\nlanding:\n  opens_with: hero\ncarousel: swiper-carousel\nreference_routes: [/exemplo]\ncomponent_checklist: [2, 3]\n---\n# Guide\n\n## Design QA checklist\n\n1. A page opens with a hero.\n2. Square corners.\n3. Tokens only.\n`;
    const qaReport =
      (design_checks: unknown[], passed = true) =>
      () =>
        envelopeText({
          status: "success",
          passed,
          checked_urls: ["http://site.test/x"],
          design_checks,
        });

    beforeEach(() => put(TEST_DESIGN_GUIDE.path, GUIDE));

    it("QA is told which items apply to a component, and not the page-level ones", async () => {
      const { members, result } = await runScenario(SCENARIOS["all green"] as Scenario, {
        qaReplies: [
          qaReport([
            { item: 2, passed: true, note: "square" },
            { item: 3, passed: true, note: "tokens" },
          ]),
        ],
      });
      expect(members.ds_qa.asked[0]).toMatch(/checklist_items\s+2, 3/);
      expect(result?.accepted).toBe(true);
    });

    it("a report that skips one of its items goes back to QA", async () => {
      const { members, result } = await runScenario(SCENARIOS["all green"] as Scenario, {
        qaReplies: [
          qaReport([{ item: 2, passed: true }]),
          qaReport([
            { item: 2, passed: true },
            { item: 3, passed: true },
          ]),
        ],
      });
      expect(members.ds_qa.asked).toHaveLength(2);
      expect(members.ds_qa.asked[1]).toContain("lacks item(s) 3");
      expect(result?.accepted).toBe(true);
    });

    it("a pass over a failed item goes back to QA", async () => {
      const { members } = await runScenario(SCENARIOS["all green"] as Scenario, {
        qaReplies: [
          qaReport([
            { item: 2, passed: false, note: "rounded corners" },
            { item: 3, passed: true },
          ]),
          qaReport(
            [
              { item: 2, passed: false, note: "rounded corners" },
              { item: 3, passed: true },
            ],
            false,
          ),
        ],
      });
      expect(members.ds_qa.asked[1]).toContain("#2");
    });
  });

  it("commits nothing when QA never passes", async () => {
    const { result, names } = await runScenario(SCENARIOS["qa always fails"] as Scenario);
    expect(result?.accepted).toBe(false);
    expect(result?.reason).toContain("delivery still failed after 3 repair round(s)");
    expect(result?.reason).toContain("the browser check still found blocking problems");
    expect(names).toContain("repair_3");
    expect(names).not.toContain("commit");
    expect((await lastCommit()).subject).toBe("launchpad");
  });

  it("commits nothing when the checks stay red", async () => {
    const { result, names } = await runScenario(SCENARIOS["checks always red"] as Scenario);
    expect(result?.accepted).toBe(false);
    expect(result?.reason).toContain("the checks still failed after 2 fix(es)");
    // the first round, then three repair rounds; nothing is reviewed, checked in a browser or committed
    expect(names.slice(0, 13)).toEqual([
      "request",
      "preflight",
      "brief",
      "plan",
      "verdict",
      "spec",
      "build",
      "verify_1",
      "fix_1",
      "verify_2",
      "fix_2",
      "verify_3",
      "repair_1",
    ]);
    expect(names).toContain("repair_3");
    expect(names.some((n) => n.startsWith("review") || n === "commit")).toBe(false);
  });

  it("checks that stay red for a whole round get a repair, and the run still ends accepted", async () => {
    const { result, names } = await runScenario({
      checks: [false, false, false, true],
      reviews: [true],
      qa: [true],
    });
    expect(result).toEqual({ accepted: true });
    expect(names).toContain("repair_1");
    expect(names).toContain("verify_1_retry_1");
    expect(names.at(-1)).toBe("commit");
    expect((await lastCommit()).subject).toBe("feat(site): add the quote band");
  });

  it("a QA that fails twice in a round goes back to the builder and the browser runs again", async () => {
    const { result, names } = await runScenario({
      checks: [true],
      reviews: [true],
      qa: [false, false, true],
    });
    expect(result).toEqual({ accepted: true });
    expect(names.slice(names.indexOf("qa_1"))).toEqual([
      "qa_1",
      "fix_qa",
      "verify_qa",
      "qa_2",
      "repair_1",
      "verify_1_retry_1",
      "review_1_retry_1",
      "qa_1_retry_1",
      "commit_message",
      "commit",
    ]);
  });

  it("a stage failing hard is never repaired", async () => {
    const { names, error } = await runScenario(SCENARIOS["all green"] as Scenario, {
      site: fakeSite({ nextUp: false }).site,
    });
    expect(error).toBeInstanceOf(BlockedError);
    expect(names).not.toContain("repair_1");
  });

  it("re-runs the checks after an approved revision", async () => {
    const { names } = await runScenario(SCENARIOS["review rejects once"] as Scenario);
    expect(names).toContain("reverify");
    expect(names.indexOf("reverify")).toBeGreaterThan(names.indexOf("review_2"));
  });

  it("the committer is told exactly which files the commit holds", async () => {
    const { members } = await runScenario(SCENARIOS["all green"] as Scenario);
    const ask = members.committer.asked[0] ?? "";
    const files = JSON.parse(/"changed_files": (\[[^\]]*\])/.exec(ask)?.[1] ?? "[]");
    expect(files.sort()).toEqual([
      CATALOG_DEMOS,
      "next/components/site/sections/quote-band.demo.tsx",
      "next/components/site/sections/quote-band.md",
      "next/components/site/sections/quote-band.tsx",
      SECTION_REGISTRY,
      "specs/abc12345_quote-band.md",
      sectionComponentPath(`site-sections.${SLUG}`),
    ]);
  });

  it("commits under the run's own message when the committer fails", async () => {
    const committer = {
      ...scriptedMember("committer", []),
      ask: async () => {
        throw new Error("Service temporarily unavailable due to resource pressure");
      },
    };
    const { result, recorder } = await runScenario(SCENARIOS["all green"] as Scenario, {
      committer,
    });
    expect(result?.accepted).toBe(true);
    const { subject, files } = await lastCommit();
    expect(subject).toMatch(/^sssf\(abc12345\): create quote-band: /);
    expect(files).toContain("next/components/site/sections/quote-band.tsx");
    const phase = [...recorder.phases.values()].find((p) => p.name === "commit_message");
    expect(phase?.status).toBe("success");
  });

  it("commits under the run's own message when the committer never sends valid JSON", async () => {
    const committer = scriptedMember("committer", ["here is your commit message: fix stuff"]);
    const { result } = await runScenario(SCENARIOS["all green"] as Scenario, { committer });
    expect(result?.accepted).toBe(true);
    expect((await lastCommit()).subject).toMatch(/^sssf\(abc12345\): /);
  });

  it("a cancelled committer still ends the run, with nothing committed", async () => {
    const before = (await git.run(["rev-parse", "HEAD"])).stdout.trim();
    const committer = scriptedMember("committer", [reply("", { stopReason: "cancelled" })]);
    const { result, error } = await runScenario(SCENARIOS["all green"] as Scenario, {
      committer,
    });
    expect(result).toBeUndefined();
    expect(error).toBeInstanceOf(CancelledError);
    expect((await git.run(["rev-parse", "HEAD"])).stdout.trim()).toBe(before);
  });

  it("commits the types Strapi regenerated, but never ones that were dirty before the run", async () => {
    put(GENERATED, "export {}; // regenerated\n");
    put("strapi/types/generated/contentTypes.d.ts", "// the engineer's own edit\n");
    const site = fakeSite({
      settles: [
        ["strapi/types/generated/contentTypes.d.ts"],
        [GENERATED, "strapi/types/generated/contentTypes.d.ts"],
      ],
    }).site;
    const { result } = await runScenario(SCENARIOS["all green"] as Scenario, { site });
    expect(result?.accepted).toBe(true);
    const { files } = await lastCommit();
    expect(files).toContain(GENERATED);
    expect(files).not.toContain("strapi/types/generated/contentTypes.d.ts");
  });
});
