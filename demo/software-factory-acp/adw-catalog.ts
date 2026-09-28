import type { AvailableCommand, SessionConfigOption } from "@agentclientprotocol/sdk";

/**
 * Pure catalog of the seven AI Developer Workflows (ADWs). This module has zero node-runtime
 * imports so it can be imported from the browser demo bundle too, for rendering the ADW picker
 * without pulling in git/fs/child_process.
 */
export type AdwId =
  | "prompt"
  | "scout"
  | "plan"
  | "build"
  | "plan_build"
  | "plan_build_test"
  | "simple_sdlc";

export type RoleName = "planner" | "builder" | "scout" | "reviewer" | "documenter";

/** How a planned phase gets its work done: a deterministic step, an agent turn, or raw code. */
export type PhaseKind = "engineer" | "agent" | "code";

export interface PlannedPhase {
  name: string;
  kind: PhaseKind;
  /** The role that owns this phase, when it is an agent phase */
  owner?: RoleName;
}

export interface AdwSpec {
  id: AdwId;
  name: string;
  description: string;
  requiredRoles: RoleName[];
  commits: boolean;
  runsTests: boolean;
  plannedPhases: PlannedPhase[];
}

// The seven core ADWs from SSSF. plannedPhases previews what a run will do before it starts;
// the real execution engine (a later phase) decides at runtime whether fix/retest phases
// actually run, but the plan card always shows the full possible sequence up front.
export const ADWS: [AdwSpec, ...AdwSpec[]] = [
  {
    id: "prompt",
    name: "Prompt",
    description: "Send one message straight to a single agent role. No plan, no gates.",
    requiredRoles: ["builder"],
    commits: false,
    runsTests: false,
    plannedPhases: [{ name: "prompt", kind: "agent", owner: "builder" }],
  },
  {
    id: "scout",
    name: "Scout",
    description: "Find and report where things live in the codebase. Changes nothing.",
    requiredRoles: ["scout"],
    commits: false,
    runsTests: false,
    plannedPhases: [{ name: "scout", kind: "agent", owner: "scout" }],
  },
  {
    id: "plan",
    name: "Plan",
    description: "Turn a request into a plan the builder can implement without asking questions.",
    requiredRoles: ["planner"],
    commits: true,
    runsTests: false,
    plannedPhases: [
      { name: "plan", kind: "agent", owner: "planner" },
      { name: "commit_plan", kind: "engineer" },
    ],
  },
  {
    id: "build",
    name: "Build",
    description: "Implement an existing plan exactly as written.",
    requiredRoles: ["builder"],
    commits: true,
    runsTests: false,
    plannedPhases: [
      { name: "build", kind: "agent", owner: "builder" },
      { name: "commit_build", kind: "engineer" },
    ],
  },
  {
    id: "plan_build",
    name: "Plan + Build",
    description: "Plan the change, then build it. No tests, no review.",
    requiredRoles: ["planner", "builder"],
    commits: true,
    runsTests: false,
    plannedPhases: [
      { name: "plan", kind: "agent", owner: "planner" },
      { name: "commit_plan", kind: "engineer" },
      { name: "build", kind: "agent", owner: "builder" },
      { name: "commit_build", kind: "engineer" },
    ],
  },
  {
    id: "plan_build_test",
    name: "Plan + Build + Test",
    description: "Plan, build, then run the test suite with up to three fix/retest rounds.",
    requiredRoles: ["planner", "builder"],
    commits: true,
    runsTests: true,
    plannedPhases: [
      { name: "plan", kind: "agent", owner: "planner" },
      { name: "commit_plan", kind: "engineer" },
      { name: "build", kind: "agent", owner: "builder" },
      { name: "test_1", kind: "code" },
      { name: "fix_1", kind: "agent", owner: "builder" },
      { name: "test_2", kind: "code" },
      { name: "fix_2", kind: "agent", owner: "builder" },
      { name: "test_3", kind: "code" },
      { name: "fix_3", kind: "agent", owner: "builder" },
      { name: "commit_build", kind: "engineer" },
    ],
  },
  {
    id: "simple_sdlc",
    name: "Simple SDLC",
    description:
      "Full loop: plan, build, test with fix rounds, review with revise rounds, document. Three commits.",
    requiredRoles: ["planner", "builder", "reviewer", "documenter"],
    commits: true,
    runsTests: true,
    plannedPhases: [
      { name: "plan", kind: "agent", owner: "planner" },
      { name: "commit_plan", kind: "engineer" },
      { name: "build", kind: "agent", owner: "builder" },
      { name: "test_1", kind: "code" },
      { name: "fix_1", kind: "agent", owner: "builder" },
      { name: "test_2", kind: "code" },
      { name: "fix_2", kind: "agent", owner: "builder" },
      { name: "test_3", kind: "code" },
      { name: "fix_3", kind: "agent", owner: "builder" },
      { name: "commit_build", kind: "engineer" },
      { name: "review", kind: "agent", owner: "reviewer" },
      { name: "revise_1", kind: "agent", owner: "builder" },
      { name: "review_2", kind: "agent", owner: "reviewer" },
      { name: "revise_2", kind: "agent", owner: "builder" },
      { name: "review_3", kind: "agent", owner: "reviewer" },
      { name: "retest", kind: "code" },
      { name: "commit_review", kind: "engineer" },
      { name: "document", kind: "agent", owner: "documenter" },
      { name: "commit_document", kind: "engineer" },
    ],
  },
];

export const ADW_CONFIG_ID = "adw";
export const ROSTER_CONFIG_ID = "roster";

/** Looks up an ADW by id, for callers that only have the string off a session config change. */
export function adwById(id: string): AdwSpec | undefined {
  return ADWS.find((adw) => adw.id === id);
}

// Kept as a small literal list (rather than importing roster.ts) so this module stays free of
// any node-runtime dependency chain and can be pulled straight into the browser demo bundle.
// roster.ts's ROSTERS is the source of truth for the actual role assignments; these entries
// only need to match its ids and names for the picker to line up.
const ROSTER_OPTIONS: Array<{ id: string; name: string; description: string }> = [
  { id: "claude-only", name: "Claude only", description: "Every role runs on Claude Code." },
  {
    id: "mixed",
    name: "Mixed",
    description:
      "Planner and reviewer on Claude, builder on Codex, scout on Antigravity, documenter on OpenCode.",
  },
];

/**
 * The two session config selectors the factory offers: which ADW to run, and which roster of
 * agents plays each role. Shaped exactly like teamConfigOptions in teams-acp/teams.ts so the
 * demo's existing config-option rendering works unmodified.
 */
export function factoryConfigOptions(adwId: AdwId, rosterId: string): SessionConfigOption[] {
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
      id: ROSTER_CONFIG_ID,
      name: "Roster",
      category: ROSTER_CONFIG_ID,
      type: "select",
      currentValue: rosterId,
      options: ROSTER_OPTIONS.map((r) => ({
        value: r.id,
        name: r.name,
        description: r.description,
      })),
    },
  ];
}

/** Slash commands for every ADW, so the client's command palette lists them directly. */
export function factoryCommands(): AvailableCommand[] {
  return ADWS.map((adw) => ({
    name: adw.id,
    description: adw.description,
    input: { hint: "the request to send" },
  }));
}

export interface ParsedAdwCommand {
  adwId?: AdwId;
  agent?: RoleName;
  prompt: string;
}

const ROLE_NAMES: RoleName[] = ["planner", "builder", "scout", "reviewer", "documenter"];

/**
 * Parses `/adwid [--agent role] rest of the message...`. Falls through to a plain prompt (no
 * adwId, no agent) when the text has no leading slash command, so callers can always send
 * whatever the user typed through the same code path.
 */
export function parseAdwCommand(text: string): ParsedAdwCommand {
  const trimmed = text.trimStart();
  const match = trimmed.match(/^\/(\S+)([\s\S]*)$/);
  if (!match) return { prompt: text };
  const [, command, rest] = match;
  const adw = adwById(command ?? "");
  if (!adw) return { prompt: text };

  let remainder = (rest ?? "").trimStart();
  let agent: RoleName | undefined;
  const agentMatch = remainder.match(/^--agent[= ]+(\S+)([\s\S]*)$/);
  if (agentMatch) {
    const [, roleText, after] = agentMatch;
    const role = ROLE_NAMES.find((r) => r === roleText);
    if (role) {
      agent = role;
      remainder = (after ?? "").trimStart();
    }
  }
  return { adwId: adw.id, agent, prompt: remainder };
}
