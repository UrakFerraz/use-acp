import type { AgentType, SubagentPolicy } from "../../../backend/src/newio/contract.ts";

/** What an agent program lets the connector decide about sub-agents, and when it takes hold */
export interface SubagentSupport {
  /** Sessions can be kept from starting sub-agents */
  off: boolean;
  /** The program's own team of sub-agents can be set up */
  team: boolean;
  /** A team's sub-agents can run on a model, and an effort, of their own */
  teamModel: boolean;
  teamEffort: boolean;
  /** A session takes it when it opens, or only a restarted agent does */
  applies: "session" | "start";
}

/** By agent type; a type that isn't here decides about sub-agents by itself, always */
export const SUBAGENT_SUPPORT: Partial<Record<AgentType, SubagentSupport>> = {
  "claude-code": { off: true, team: true, teamModel: true, teamEffort: false, applies: "session" },
  codex: { off: true, team: true, teamModel: true, teamEffort: true, applies: "start" },
  opencode: { off: true, team: true, teamModel: true, teamEffort: true, applies: "start" },
};

export const SUBAGENT_OPTIONS: Array<{ policy: SubagentPolicy; label: string; hint: string }> = [
  {
    policy: "agent",
    label: "Agent decides (default)",
    hint: "Each session starts sub-agents when the agent sees fit, by its program's own rules.",
  },
  { policy: "off", label: "Off", hint: "Sessions work alone: they cannot start sub-agents." },
  {
    policy: "team",
    label: "Team",
    hint: "Each session may run its own team of sub-agents, on the model and effort below when given.",
  },
];

/** Whether a type takes a policy; "agent" needs nothing from the program */
export function supportsPolicy(type: AgentType, policy: SubagentPolicy): boolean {
  if (policy === "agent") return true;
  return SUBAGENT_SUPPORT[type]?.[policy] ?? false;
}
