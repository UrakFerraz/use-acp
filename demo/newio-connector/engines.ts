import type { NewioRuntime } from "../../backend/src/newio/contract.ts";
import { supportsPolicy } from "../lib/newio/subagents.ts";

type Policy = Pick<NewioRuntime, "type" | "subagents" | "team_model" | "team_effort">;
type Json = Record<string, unknown>;

/** The policy to act on: the agent's own call unless its program can do what was asked */
function policyOf(runtime: Policy): "agent" | "off" | "team" {
  const policy = runtime.subagents ?? "agent";
  return supportsPolicy(runtime.type, policy) ? policy : "agent";
}

/**
 * What a session is opened with so its program follows the agent's sub-agent policy. Claude Code
 * takes its options per session, and rebuilds a loaded session whose options changed, so this
 * goes on `session/new` and `session/load` alike. Nothing when the agent decides by itself.
 */
export function sessionMeta(runtime: Policy): Json | undefined {
  if (runtime.type !== "claude-code") return undefined;
  const policy = policyOf(runtime);
  if (policy === "off") return { claudeCode: { options: { disallowedTools: ["Agent"] } } };
  if (policy !== "team") return undefined;
  const env = {
    CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1",
    // With no model of its own, the team runs on whatever the session does
    CLAUDE_CODE_SUBAGENT_MODEL: runtime.team_model || "inherit",
    // Without it the model may name another in the tool call, or an agent file may
    CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1",
  };
  return { claudeCode: { options: { env } } };
}

/**
 * The JSON config variables a program reads at launch, and what the policy puts in each. A team
 * with no model or effort of its own needs nothing here: Codex and OpenCode sub-agents run on
 * what their session does, and setting it apart would go stale when the agent's model changes.
 */
function launchConfig(runtime: Policy): Record<string, Json> {
  const policy = policyOf(runtime);
  if (policy === "agent") return {};
  if (runtime.type === "codex") {
    if (policy === "off") {
      return { CODEX_CONFIG: { features: { multi_agent: false, multi_agent_v2: false } } };
    }
    const agents: Json = {};
    if (runtime.team_model) agents.default_subagent_model = runtime.team_model;
    if (runtime.team_effort) agents.default_subagent_reasoning_effort = runtime.team_effort;
    return Object.keys(agents).length > 0 ? { CODEX_CONFIG: { agents } } : {};
  }
  if (runtime.type === "opencode") {
    if (policy === "off") return { OPENCODE_PERMISSION: { task: "deny" } };
    if (!runtime.team_model) return {};
    // Its built-in sub-agents; a variant only counts with the agent's own model
    const member = {
      model: runtime.team_model,
      ...(runtime.team_effort ? { variant: runtime.team_effort } : {}),
    };
    return { OPENCODE_CONFIG_CONTENT: { agent: { general: member, explore: member } } };
  }
  return {};
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function merge(into: Json, from: Json): Json {
  const merged: Json = { ...into };
  for (const [key, value] of Object.entries(from)) {
    const existing = merged[key];
    merged[key] = isObject(existing) && isObject(value) ? merge(existing, value) : value;
  }
  return merged;
}

/**
 * The environment an agent is launched with: the one it would get anyway, plus what its program
 * needs to follow the sub-agent policy. A variable the owner already set is merged into, since
 * these hold a whole config; one that isn't JSON is left alone and named in `skipped`.
 */
export function spawnEnv<T extends Record<string, string | undefined>>(
  runtime: Policy,
  base: T,
): { env: T; skipped: string[] } {
  const env: Record<string, string | undefined> = { ...base };
  const skipped: string[] = [];
  for (const [name, config] of Object.entries(launchConfig(runtime))) {
    let existing: unknown = {};
    if (env[name]) {
      try {
        existing = JSON.parse(env[name] as string);
      } catch {
        existing = null;
      }
    }
    if (!isObject(existing)) {
      skipped.push(name);
      continue;
    }
    env[name] = JSON.stringify(merge(existing, config));
  }
  return { env: env as T, skipped };
}
