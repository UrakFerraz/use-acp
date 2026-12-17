import type { AvailableCommand, SessionConfigOption } from "@agentclientprotocol/sdk";

/**
 * Pure catalog of the AI Developer Workflows (ADWs): the twelve of super-simple-software-factory's
 * `example` branch, plus the design-system ADWs written for launchpad (ds_*). This module has
 * zero node-runtime imports so it can be imported from the
 * browser demo bundle too, for the ADW picker and the waterfall's "still to come" rows.
 */
export type AdwId =
  | "prompt"
  | "scout"
  | "plan"
  | "build"
  | "build_review"
  | "build_test"
  | "document"
  | "plan_build"
  | "plan_build_test"
  | "plan_build_test_quality"
  | "quality"
  | "simple_sdlc"
  | "ds_component"
  | "ds_landing"
  | "hello_world"
  | "lp_release"
  | "lp_revert"
  | "lp_content"
  | "lp_change"
  | "lp_deps";

/** An agent name from the config's roster (planner, builder, scout, reviewer, documenter, ...) */
export type AgentName = string;

/** engineer: the human's request; agent: a coding-agent turn; code: deterministic work */
export type PhaseKind = "engineer" | "agent" | "code";

/** Owners of the non-agent phases, as the trace records them. */
export const ENGINEER_OWNER = "engineer";
export const GIT_OWNER = "git";
export const QUALITY_OWNER = "quality";
/** The launchpad deployer (deploy/deployer), for lp_release's build, deploy and rollback */
export const DEPLOY_OWNER = "deployer";

export interface PlannedPhase {
  name: string;
  kind: PhaseKind;
  /** The agent name, or git/quality for code phases, or "engineer" for the request */
  owner: string;
  /** Runs only on some paths through the ADW (a fix after a red test, a revision) */
  optional?: boolean;
  /** An optional phase that is certain to run once this other phase has run (test_2 after fix_1) */
  certainAfter?: string;
}

export interface AdwSpec {
  id: AdwId;
  /** The upstream script name, e.g. adw_plan_build; the trace's `adw_name` */
  script: string;
  name: string;
  description: string;
  requiredAgents: AgentName[];
  /**
   * Agents only some runs call (lp_release's content editor, for a release that brings a
   * landing): not checked when a run starts, but by the ADW before it needs them.
   */
  optionalAgents?: AgentName[];
  /** Phase names in the order they can run: the worst case, with optional phases marked */
  plannedPhases: PlannedPhase[];
  /**
   * The roster this ADW is written for. A run whose chosen roster lacks the ADW's agents runs on
   * this one instead (and says so), so a kanban card or a session left on the default roster
   * still works.
   */
  roster?: string;
  /** Takes `--fault` (faults.ts): an ADW built to prove the run repairs itself, never a real one */
  acceptsFaults?: boolean;
}

const request: PlannedPhase = { name: "request", kind: "engineer", owner: ENGINEER_OWNER };
const agent = (name: string, owner: AgentName, extra: Partial<PlannedPhase> = {}) => ({
  name,
  kind: "agent" as const,
  owner,
  ...extra,
});
const code = (name: string, owner: string, extra: Partial<PlannedPhase> = {}) => ({
  name,
  kind: "code" as const,
  owner,
  ...extra,
});

/** test_1 / fix_1 / test_2 / ... : every fix is optional, every later test certain after a fix. */
function testFixLoop(
  loops: number,
  test: string,
  lastFix: boolean,
  builder: AgentName = "builder",
): PlannedPhase[] {
  const phases: PlannedPhase[] = [];
  for (let i = 1; i <= loops; i++) {
    phases.push(
      code(
        `${test}_${i}`,
        QUALITY_OWNER,
        i === 1 ? {} : { optional: true, certainAfter: `fix_${i - 1}` },
      ),
    );
    if (i < loops || lastFix) phases.push(agent(`fix_${i}`, builder, { optional: true }));
  }
  return phases;
}

/** review_1 / revise_1 / review_2 / ... : the last review is never followed by a revision. */
function reviewLoop(
  loops: number,
  reviewer: AgentName = "reviewer",
  builder: AgentName = "builder",
): PlannedPhase[] {
  const phases: PlannedPhase[] = [];
  for (let i = 1; i <= loops; i++) {
    phases.push(
      agent(
        `review_${i}`,
        reviewer,
        i === 1 ? {} : { optional: true, certainAfter: `revise_${i - 1}` },
      ),
    );
    if (i < loops) phases.push(agent(`revise_${i}`, builder, { optional: true }));
  }
  return phases;
}

/** Upstream constants, shared with the ADW implementations so the plan and the code agree. */
export const MAX_FIX_LOOPS = 3;
/** Rounds of repair -> verify -> review -> retry a failed stage gets before the run gives up */
export const MAX_RECOVERIES = 3;
export const BUILD_REVIEW_MAX_REVISIONS = 3;
export const SDLC_MAX_REVISIONS = 2;
/** Design-system ADWs: review rounds, and browser checks (one fix between them) */
export const DS_MAX_REVIEWS = 2;
export const DS_MAX_QA = 2;
export const DESIGN_SYSTEM_ROSTER = "design-system";
/** Every role on agy's cheapest model: the roster hello_world runs its fault matrix on */
export const AGY_CHEAP_ROSTER = "agy-cheap";

export const ADWS: [AdwSpec, ...AdwSpec[]] = [
  {
    id: "prompt",
    script: "adw_prompt",
    name: "Prompt",
    description: "The smallest ADW: one agent, one prompt, traced end to end.",
    requiredAgents: ["builder"],
    plannedPhases: [request, agent("prompt", "builder")],
  },
  {
    id: "scout",
    script: "adw_scout",
    name: "Scout",
    description: "Find and report where things live in the codebase. Changes nothing.",
    requiredAgents: ["scout"],
    plannedPhases: [request, agent("scout", "scout")],
  },
  {
    id: "plan",
    script: "adw_plan",
    name: "Plan",
    description: "Turn a request into a plan the builder can implement without asking questions.",
    requiredAgents: ["planner"],
    plannedPhases: [request, agent("plan", "planner")],
  },
  {
    id: "build",
    script: "adw_build",
    name: "Build",
    description: "Implement the request. No commit, no tests.",
    requiredAgents: ["builder"],
    plannedPhases: [request, agent("build", "builder")],
  },
  {
    id: "build_review",
    script: "adw_build_review",
    name: "Build + Review",
    description: "Build, then a reviewer rules on every requirement, with up to two revisions.",
    requiredAgents: ["builder", "reviewer"],
    plannedPhases: [request, agent("build", "builder"), ...reviewLoop(BUILD_REVIEW_MAX_REVISIONS)],
  },
  {
    id: "build_test",
    script: "adw_build_test",
    name: "Build + Test",
    description: "Build, then run the suite; failures flow back to the builder, three rounds max.",
    requiredAgents: ["builder"],
    plannedPhases: [
      request,
      agent("build", "builder"),
      ...testFixLoop(MAX_FIX_LOOPS, "test", true),
    ],
  },
  {
    id: "document",
    script: "adw_document",
    name: "Document",
    description: "Capture the diff against a base ref and write it up for an engineer.",
    requiredAgents: ["documenter"],
    plannedPhases: [request, code("changes", GIT_OWNER), agent("document", "documenter")],
  },
  {
    id: "plan_build",
    script: "adw_plan_build",
    name: "Plan + Build",
    description: "Plan the change, build it, commit once. No tests, no review.",
    requiredAgents: ["planner", "builder"],
    plannedPhases: [
      request,
      agent("plan", "planner"),
      agent("build", "builder"),
      code("commit", GIT_OWNER),
    ],
  },
  {
    id: "plan_build_test",
    script: "adw_plan_build_test",
    name: "Plan + Build + Test",
    description: "Plan, build, test with up to three fix rounds; commit only a green suite.",
    requiredAgents: ["planner", "builder"],
    plannedPhases: [
      request,
      agent("plan", "planner"),
      agent("build", "builder"),
      ...testFixLoop(MAX_FIX_LOOPS, "test", true),
      code("commit", GIT_OWNER),
    ],
  },
  {
    id: "plan_build_test_quality",
    script: "adw_plan_build_test_quality",
    name: "Plan + Build + Quality",
    description: "Plan, build, then lint/typecheck/build/test with fix rounds; commit when clean.",
    requiredAgents: ["planner", "builder"],
    plannedPhases: [
      request,
      agent("plan", "planner"),
      agent("build", "builder"),
      ...testFixLoop(MAX_FIX_LOOPS, "verify", false),
      code("commit", GIT_OWNER),
    ],
  },
  {
    id: "quality",
    script: "adw_quality",
    name: "Quality",
    description: "Run the deterministic quality blocks. No agents.",
    requiredAgents: [],
    plannedPhases: [request, code("quality", QUALITY_OWNER)],
  },
  {
    id: "simple_sdlc",
    script: "adw_simple_sdlc",
    name: "Simple SDLC",
    description:
      "Plan, build, test and fix, review and revise, then document. Three commits: plan, code, docs.",
    requiredAgents: ["planner", "builder", "reviewer", "documenter"],
    plannedPhases: [
      request,
      agent("plan", "planner"),
      code("commit_plan", GIT_OWNER),
      agent("build", "builder"),
      ...testFixLoop(MAX_FIX_LOOPS, "test", true),
      ...reviewLoop(SDLC_MAX_REVISIONS),
      code("retest", QUALITY_OWNER, { optional: true }),
      code("commit_build", GIT_OWNER),
      code("changes", GIT_OWNER),
      agent("document", "documenter"),
      code("commit_docs", GIT_OWNER),
    ],
  },
  {
    id: "ds_component",
    script: "adw_ds_component",
    name: "Design-system component",
    description:
      "Create (or adopt) one design-system component from a prompt and its attachments, designed from the workspace's design guide: it stops for an answer when the request is unclear, reuses first, builds the component with its docs, demo, Strapi component and registry entry, then checks, review, a browser check against the guide's checklist, one commit.",
    requiredAgents: ["ds_planner", "ds_builder", "ds_reviewer", "ds_qa", "committer"],
    roster: DESIGN_SYSTEM_ROSTER,
    plannedPhases: [
      request,
      // Only in launchpad: the card's aos/* branch, pushed for review at the end
      code("branch", GIT_OWNER, { optional: true }),
      code("preflight", QUALITY_OWNER),
      code("brief", QUALITY_OWNER),
      agent("plan", "ds_planner"),
      code("verdict", QUALITY_OWNER),
      code("spec", QUALITY_OWNER),
      agent("build", "ds_builder"),
      ...testFixLoop(MAX_FIX_LOOPS, "verify", false, "ds_builder"),
      ...reviewLoop(DS_MAX_REVIEWS, "ds_reviewer", "ds_builder"),
      code("reverify", QUALITY_OWNER, { optional: true }),
      agent("qa_1", "ds_qa"),
      agent("fix_qa", "ds_builder", { optional: true }),
      code("verify_qa", QUALITY_OWNER, { optional: true, certainAfter: "fix_qa" }),
      agent("qa_2", "ds_qa", { optional: true, certainAfter: "fix_qa" }),
      // A round that fails goes back here; the round then runs again as <phase>_retry_<n>
      agent("repair_1", "ds_builder", { optional: true }),
      agent("commit_message", "committer"),
      code("commit", GIT_OWNER),
      code("push", GIT_OWNER, { optional: true }),
    ],
  },
  {
    id: "ds_landing",
    script: "adw_ds_landing",
    name: "Design-system landing page",
    description:
      "Design one landing page from the workspace's design guide and build it: the sections it needs adopted or built, a Strapi single type and its Next route, checks, review, the content written as a Strapi draft, a browser check of the draft, one commit.",
    requiredAgents: [
      "ds_planner",
      "ds_builder",
      "ds_reviewer",
      "content_editor",
      "ds_qa",
      "committer",
    ],
    roster: DESIGN_SYSTEM_ROSTER,
    plannedPhases: [
      request,
      // Only in launchpad: the card's aos/* branch, pushed for review at the end
      code("branch", GIT_OWNER, { optional: true }),
      code("preflight", QUALITY_OWNER),
      code("brief", QUALITY_OWNER),
      agent("plan", "ds_planner"),
      code("verdict", QUALITY_OWNER),
      code("spec", QUALITY_OWNER),
      code("document_missing", QUALITY_OWNER, { optional: true }),
      // Only when the page needs sections the registry lacks: adopted or new, built before it
      agent("build_sections", "ds_builder", { optional: true }),
      agent("build", "ds_builder"),
      ...testFixLoop(MAX_FIX_LOOPS, "verify", false, "ds_builder"),
      ...reviewLoop(DS_MAX_REVIEWS, "ds_reviewer", "ds_builder"),
      code("reverify", QUALITY_OWNER, { optional: true }),
      code("strapi_ready", QUALITY_OWNER),
      agent("content", "content_editor"),
      agent("qa_1", "ds_qa"),
      agent("fix_qa", "ds_builder", { optional: true }),
      code("verify_qa", QUALITY_OWNER, { optional: true, certainAfter: "fix_qa" }),
      code("strapi_ready_qa", QUALITY_OWNER, { optional: true, certainAfter: "fix_qa" }),
      agent("content_qa", "content_editor", { optional: true, certainAfter: "fix_qa" }),
      agent("qa_2", "ds_qa", { optional: true, certainAfter: "fix_qa" }),
      // A round that fails goes back here; the round then runs again as <phase>_retry_<n>
      agent("repair_1", "ds_builder", { optional: true }),
      agent("commit_message", "committer"),
      code("commit", GIT_OWNER),
      code("push", GIT_OWNER, { optional: true }),
    ],
  },
  {
    id: "lp_release",
    script: "adw_lp_release",
    name: "Launchpad release",
    description:
      "Put an approved launchpad branch (aos/<card>, named in the request) in production: rebase onto production, push, wait for GitHub Actions' images, deploy through the deployer, smoke test from the internet (noindex included), publish each new landing's content in production's Strapi, check production in a browser; any failure after the push rolls back. Only for a branch the engineer approved.",
    requiredAgents: ["prod_qa"],
    optionalAgents: ["content_editor_prod"],
    roster: DESIGN_SYSTEM_ROSTER,
    plannedPhases: [
      request,
      code("preflight", QUALITY_OWNER),
      code("rebase", GIT_OWNER),
      code("push", GIT_OWNER),
      code("wait_build", DEPLOY_OWNER),
      code("deploy", DEPLOY_OWNER),
      code("smoke", QUALITY_OWNER),
      // Only when the release adds or changes a landing's spec
      agent("content_prod", "content_editor_prod", { optional: true }),
      agent("qa_prod", "prod_qa"),
      code("rollback", DEPLOY_OWNER, { optional: true }),
    ],
  },
  {
    id: "lp_revert",
    script: "adw_lp_revert",
    name: "Launchpad revert",
    description:
      "Undo the newest launchpad release (its sha, named in the request): check production runs it and nothing came after, start the version that ran before through the deployer, move production's branch back, smoke test from the internet. Only for the card's \"Reverter\".",
    requiredAgents: [],
    roster: DESIGN_SYSTEM_ROSTER,
    plannedPhases: [
      request,
      code("preflight", DEPLOY_OWNER),
      code("rollback", DEPLOY_OWNER),
      code("reset", GIT_OWNER),
      code("smoke", QUALITY_OWNER),
    ],
  },
  {
    id: "lp_content",
    script: "adw_lp_content",
    name: "Launchpad content",
    description:
      "Change a text, banner, image or button on the live launchpad site and publish it at once, through production's Strapi (no code, no deploy, no approval): the request's images uploaded to the media library, the editor reads Strapi and names the fields, the factory writes and publishes them without losing any relation or image, the pages checked from the internet and in a browser.",
    requiredAgents: ["content_editor_prod", "prod_qa"],
    roster: DESIGN_SYSTEM_ROSTER,
    plannedPhases: [
      request,
      code("preflight", QUALITY_OWNER),
      code("upload_media", QUALITY_OWNER, { optional: true }),
      agent("content", "content_editor_prod"),
      code("apply", QUALITY_OWNER),
      code("revalidate", QUALITY_OWNER),
      agent("qa_prod", "prod_qa"),
    ],
  },
  {
    id: "lp_change",
    script: "adw_lp_change",
    name: "Launchpad change",
    description:
      "A bug fix, layout adjustment or feature in launchpad's code, for review: the card's aos/* branch, the cause found and planned, built, checked, reviewed and checked in a browser on the dev servers, one commit, pushed. Approved on the card, lp_release puts it in production.",
    requiredAgents: ["ds_planner", "ds_builder", "ds_reviewer", "ds_qa", "committer"],
    roster: DESIGN_SYSTEM_ROSTER,
    plannedPhases: [
      request,
      code("branch", GIT_OWNER),
      code("preflight", QUALITY_OWNER),
      code("brief", QUALITY_OWNER),
      agent("plan", "ds_planner"),
      code("verdict", QUALITY_OWNER),
      code("spec", QUALITY_OWNER),
      agent("build", "ds_builder"),
      ...testFixLoop(MAX_FIX_LOOPS, "verify", false, "ds_builder"),
      ...reviewLoop(DS_MAX_REVIEWS, "ds_reviewer", "ds_builder"),
      code("reverify", QUALITY_OWNER, { optional: true }),
      agent("qa_1", "ds_qa"),
      agent("fix_qa", "ds_builder", { optional: true }),
      code("verify_qa", QUALITY_OWNER, { optional: true, certainAfter: "fix_qa" }),
      agent("qa_2", "ds_qa", { optional: true, certainAfter: "fix_qa" }),
      agent("repair_1", "ds_builder", { optional: true }),
      agent("commit_message", "committer"),
      code("commit", GIT_OWNER),
      code("push", GIT_OWNER),
    ],
  },
  {
    id: "lp_deps",
    script: "adw_lp_deps",
    name: "Launchpad dependencies",
    description:
      "Update launchpad's plugins or dependencies in the scope the request gives, or only report on them: the card's aos/* branch, the update and its fixes, checks, review, one commit, pushed, and GitHub Actions building both images from it. Approved on the card, lp_release puts it in production.",
    requiredAgents: ["ds_builder", "ds_reviewer", "committer"],
    roster: DESIGN_SYSTEM_ROSTER,
    plannedPhases: [
      request,
      code("branch", GIT_OWNER),
      code("preflight", QUALITY_OWNER),
      agent("build", "ds_builder"),
      ...testFixLoop(MAX_FIX_LOOPS, "verify", false, "ds_builder"),
      ...reviewLoop(DS_MAX_REVIEWS, "ds_reviewer", "ds_builder"),
      code("reverify", QUALITY_OWNER, { optional: true }),
      agent("repair_1", "ds_builder", { optional: true }),
      // A report-only request ends before these
      agent("commit_message", "committer", { optional: true }),
      code("commit", GIT_OWNER, { optional: true, certainAfter: "commit_message" }),
      code("push", GIT_OWNER, { optional: true, certainAfter: "commit_message" }),
      code("wait_build", DEPLOY_OWNER, { optional: true }),
    ],
  },
  {
    id: "hello_world",
    script: "adw_hello_world",
    name: "Hello world (recovery test)",
    description:
      "Write hello.mjs that prints Hello, world!: build, checks, review, a smoke run, one commit. Any failure goes back to the builder and the round runs again in the same run. Takes --fault to inject failures on purpose; meant for a scratch repo, not real work.",
    requiredAgents: ["builder", "reviewer", "committer"],
    roster: AGY_CHEAP_ROSTER,
    acceptsFaults: true,
    plannedPhases: [
      request,
      code("preflight", QUALITY_OWNER),
      agent("build", "builder"),
      ...testFixLoop(MAX_FIX_LOOPS, "verify", false),
      ...reviewLoop(BUILD_REVIEW_MAX_REVISIONS),
      code("smoke", QUALITY_OWNER),
      agent("repair_1", "builder", { optional: true }),
      agent("commit_message", "committer"),
      code("commit", GIT_OWNER),
    ],
  },
];

export const ADW_CONFIG_ID = "adw";
export const CONFIG_CONFIG_ID = "config";

/** Looks up an ADW by id, for callers that only have the string off a session config change. */
export function adwById(id: string): AdwSpec | undefined {
  return ADWS.find((adw) => adw.id === id);
}

/**
 * The phases a run has yet to reach, for the progress plan and the waterfall's queued rows:
 * everything planned after the last phase that actually ran, minus the optional ones nothing has
 * made certain yet (a `fix_2` is only a possibility until `test_2` comes back red).
 */
export function remainingPlanned(planned: PlannedPhase[], actualNames: string[]): PlannedPhase[] {
  const ran = new Set(actualNames);
  let last = -1;
  planned.forEach((phase, index) => {
    if (ran.has(phase.name)) last = index;
  });
  return planned
    .slice(last + 1)
    .filter(
      (phase) =>
        !ran.has(phase.name) &&
        (!phase.optional || (phase.certainAfter !== undefined && ran.has(phase.certainAfter))),
    );
}

export interface ConfigPreset {
  id: string;
  name: string;
  description: string;
}

/**
 * The built-in rosters (configs/*.yaml). Kept as a literal list so this module stays free of any
 * node-runtime dependency and can feed the browser's picker; config.test.ts checks it matches the
 * files. A workspace's own `.factory/sssf.config.yaml` shows up at runtime as "workspace".
 */
export const CONFIG_PRESETS: [ConfigPreset, ...ConfigPreset[]] = [
  {
    id: "sssf",
    name: "Default roster",
    description:
      "Upstream's roster on ACP agents: planner on Claude Code, builder on Antigravity, reviewer and documenter on Codex.",
  },
  {
    id: "frontier",
    name: "Frontier roster",
    description:
      "Frontier models, high thinking: Claude plans and reviews, Codex builds and scouts.",
  },
  {
    id: "claude",
    name: "Claude only",
    description: "Every agent runs on Claude Code. Works with only the Claude bridge running.",
  },
  {
    id: "design-system",
    name: "Design system",
    description:
      "For ds_component and ds_landing, from the workspace's design guide: Opus plans (medium), builds (high, with the Swiper MCP), reviews and checks in a browser, a Strapi MCP editor writes drafts, agy writes commit messages.",
  },
  {
    id: "agy-cheap",
    name: "agy, cheapest model",
    description:
      "For hello_world: builder, reviewer and committer all on agy Gemini 4 Hydrogen (Low). No Claude, no OpenCode.",
  },
];
export const DEFAULT_CONFIG_ID = "claude";
export const WORKSPACE_CONFIG_ID = "workspace";

/**
 * The two session config selectors the factory offers: which ADW to run, and which config
 * (roster) staffs its agents. Shaped like teamConfigOptions in teams-acp/teams.ts so the demo's
 * existing config-option rendering works unmodified.
 */
export function factoryConfigOptions(
  adwId: AdwId,
  configId: string,
  presets: ConfigPreset[] = CONFIG_PRESETS,
): SessionConfigOption[] {
  return [
    {
      id: ADW_CONFIG_ID,
      name: "ADW",
      category: ADW_CONFIG_ID,
      type: "select",
      currentValue: adwId,
      options: ADWS.map((adw) => ({ value: adw.id, name: adw.name, description: adw.description })),
    },
    {
      id: CONFIG_CONFIG_ID,
      name: "Config",
      category: CONFIG_CONFIG_ID,
      type: "select",
      currentValue: configId,
      options: presets.map((c) => ({ value: c.id, name: c.name, description: c.description })),
    },
  ];
}

/** Slash commands for every ADW, so the client's command palette lists them directly. */
export function factoryCommands(): AvailableCommand[] {
  return ADWS.map((adw) => ({
    name: adw.id,
    description: adw.description,
    input: { hint: "the request [--agent name] [--base ref] [--config id] [--branch aos/name]" },
  }));
}

export interface ParsedAdwCommand {
  adwId?: AdwId;
  /** --agent: which agent adw_prompt sends to */
  agent?: AgentName;
  /** --base: the ref adw_document diffs against */
  base?: string;
  /** --config: a config preset id, overriding the session's for this run */
  config?: string;
  /** --fault: faults to inject on purpose (faults.ts), only for an ADW that accepts them */
  fault?: string;
  /** --branch: the aos/* branch a launchpad run works on (the Kanban card's) */
  branch?: string;
  prompt: string;
}

const FLAG_RE = /^--(agent|base|config|fault|branch)(?:=|\s+)(\S+)\s*/;

/**
 * Parses `/adwid [--agent name] [--base ref] [--config id] [--fault spec] rest of the message...`, flags in any
 * order before the request. Falls through to a plain prompt (no adwId) when the text has no
 * leading ADW slash command, so callers can always send whatever the user typed the same way.
 */
export function parseAdwCommand(text: string): ParsedAdwCommand {
  const trimmed = text.trimStart();
  const match = trimmed.match(/^\/(\S+)([\s\S]*)$/);
  if (!match) return { prompt: text };
  const [, command, rest] = match;
  const adw = adwById(command ?? "");
  if (!adw) return { prompt: text };

  const parsed: ParsedAdwCommand = { adwId: adw.id, prompt: "" };
  let remainder = (rest ?? "").trimStart();
  for (let flag = remainder.match(FLAG_RE); flag; flag = remainder.match(FLAG_RE)) {
    const [whole, name, value] = flag;
    if (name === "agent") parsed.agent = value;
    else if (name === "base") parsed.base = value;
    else if (name === "config") parsed.config = value;
    else if (name === "fault") parsed.fault = value;
    else if (name === "branch") parsed.branch = value;
    remainder = remainder.slice(whole.length);
  }
  parsed.prompt = remainder.trim();
  return parsed;
}
