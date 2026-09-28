import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_CONFIGS } from "../lib/agents.ts";
import type { RoleName } from "./adw-catalog.ts";

// This module's own directory, so prompt paths resolve relative to prompts/<role>/ no matter
// where the process was launched from.
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

function promptPath(role: RoleName, file: "system.md" | "user.md"): string {
  return join(MODULE_DIR, "prompts", role, file);
}

function wsUrlFor(agentId: string): string {
  const agent = AGENT_CONFIGS.find((a) => a.id === agentId);
  // Falling back to the config's own recorded id keeps this from throwing at module load time;
  // resolveRoster/validateRoster surface the real problem to the caller instead.
  return agent?.wsUrl ?? "";
}

export interface RoleSpec {
  role: RoleName;
  agentId: "claude" | "codex" | "opencode" | "agy";
  wsUrl: string;
  model?: string;
  effort?: string;
  /** Color for the role's badge in the UI, as a CSS color value */
  color: string;
  /** What this role is for, shown in the roster picker */
  purpose: string;
  /** Glob patterns this role may write outside .factory/; null = unrestricted, [] = read-only */
  writes: string[] | null;
  prompts: { system: string; user: string };
}

export interface RosterSpec {
  id: string;
  name: string;
  description: string;
  roles: Record<RoleName, RoleSpec>;
  protectedFiles: string[];
  dataDir: ".factory";
}

// Upstream SSSF defaults: the planner only ever needs to write specs, the documenter only ever
// needs to write docs, and scout/reviewer are pure observers. The builder is unrestricted
// because it can touch anything the plan calls for.
const DEFAULT_WRITES: Record<RoleName, string[] | null> = {
  planner: ["specs/"],
  builder: null,
  scout: [],
  reviewer: [],
  documenter: ["app_docs/", "docs/", "**/*.md", "*.md"],
};

// This directory holds the agent's own code, so no role should ever be able to rewrite the
// factory that is supervising it, whatever writes: it declares.
export const DEFAULT_PROTECTED_FILES = ["demo/software-factory-acp/", ".env", ".env.*"];

const ROLE_COLORS: Record<RoleName, string> = {
  planner: "#8b5cf6",
  builder: "#3b82f6",
  scout: "#10b981",
  reviewer: "#f59e0b",
  documenter: "#ec4899",
};

const ROLE_PURPOSES: Record<RoleName, string> = {
  planner: "Turns a request into a plan the builder can implement without asking questions.",
  builder: "Implements the plan exactly and reports every changed file.",
  scout: "Finds and reports where things live in the codebase. Changes nothing.",
  reviewer: "Confirms what was built is what was asked for. Does not test. Changes nothing.",
  documenter: "Writes up the change from the diff. Documents only.",
};

function rolesOn(agentId: RoleSpec["agentId"]): Record<RoleName, RoleSpec> {
  const wsUrl = wsUrlFor(agentId);
  const roles = {} as Record<RoleName, RoleSpec>;
  for (const role of ["planner", "builder", "scout", "reviewer", "documenter"] as RoleName[]) {
    roles[role] = {
      role,
      agentId,
      wsUrl,
      color: ROLE_COLORS[role],
      purpose: ROLE_PURPOSES[role],
      writes: DEFAULT_WRITES[role],
      prompts: { system: promptPath(role, "system.md"), user: promptPath(role, "user.md") },
    };
  }
  return roles;
}

function roleOn(role: RoleName, agentId: RoleSpec["agentId"]): RoleSpec {
  return {
    role,
    agentId,
    wsUrl: wsUrlFor(agentId),
    color: ROLE_COLORS[role],
    purpose: ROLE_PURPOSES[role],
    writes: DEFAULT_WRITES[role],
    prompts: { system: promptPath(role, "system.md"), user: promptPath(role, "user.md") },
  };
}

export const ROSTERS: [RosterSpec, ...RosterSpec[]] = [
  {
    id: "claude-only",
    name: "Claude only",
    description: "Every role runs on Claude Code.",
    roles: rolesOn("claude"),
    protectedFiles: DEFAULT_PROTECTED_FILES,
    dataDir: ".factory",
  },
  {
    id: "mixed",
    name: "Mixed",
    description:
      "Planner and reviewer on Claude, builder on Codex, scout on Antigravity, documenter on OpenCode.",
    roles: {
      planner: roleOn("planner", "claude"),
      builder: roleOn("builder", "codex"),
      scout: roleOn("scout", "agy"),
      reviewer: roleOn("reviewer", "claude"),
      documenter: roleOn("documenter", "opencode"),
    },
    protectedFiles: DEFAULT_PROTECTED_FILES,
    dataDir: ".factory",
  },
];

export function rosterById(id: string): RosterSpec | undefined {
  return ROSTERS.find((r) => r.id === id);
}

const KNOWN_AGENT_IDS = new Set(["claude", "codex", "opencode", "agy"]);

/**
 * Applies FACTORY_<ROLE>_AGENT/MODEL/EFFORT env overrides on top of a roster's defaults, so an
 * operator can move a role to a different agent (or model/effort) without editing this file.
 */
export function resolveRoster(id: string, env: NodeJS.ProcessEnv = process.env): RosterSpec {
  const base = rosterById(id);
  if (!base) throw new Error(`unknown roster "${id}"`);

  const roles = {} as Record<RoleName, RoleSpec>;
  for (const role of Object.keys(base.roles) as RoleName[]) {
    const spec = base.roles[role];
    const prefix = `FACTORY_${role.toUpperCase()}`;
    const agentOverride = env[`${prefix}_AGENT`];
    const modelOverride = env[`${prefix}_MODEL`];
    const effortOverride = env[`${prefix}_EFFORT`];

    const agentId = (agentOverride as RoleSpec["agentId"]) ?? spec.agentId;
    roles[role] = {
      ...spec,
      agentId,
      // Only re-derive wsUrl when the agent actually changed, so an unknown override doesn't
      // silently blank out a working wsUrl.
      wsUrl: agentOverride ? wsUrlFor(agentOverride) : spec.wsUrl,
      model: modelOverride ?? spec.model,
      effort: effortOverride ?? spec.effort,
    };
  }
  return { ...base, roles };
}

/**
 * Human-readable problems with a resolved roster, checked against what a given ADW actually
 * requires. Returns an empty array when everything needed is present and looks configured.
 */
export function validateRoster(roster: RosterSpec, required: RoleName[]): string[] {
  const problems: string[] = [];
  for (const role of required) {
    const spec = roster.roles[role];
    if (!spec) {
      problems.push(`roster "${roster.id}" has no "${role}" role`);
      continue;
    }
    if (!KNOWN_AGENT_IDS.has(spec.agentId)) {
      problems.push(`role "${role}" has an unknown agentId "${spec.agentId}"`);
    }
    if (!spec.wsUrl) {
      problems.push(`role "${role}" (agent "${spec.agentId}") has no wsUrl configured`);
    }
    for (const [name, path] of [
      ["system", spec.prompts.system],
      ["user", spec.prompts.user],
    ] as const) {
      if (!existsSync(path)) {
        problems.push(`role "${role}" is missing its ${name} prompt at ${path}`);
      }
    }
  }
  return problems;
}
