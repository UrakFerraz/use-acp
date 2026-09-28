import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { TEAM_CONFIG_ID } from "../teams-acp/teams.ts";
import type { AgentConfig } from "./agents.ts";
import { isFactoryAgent } from "./factory-selection.ts";

/** The demo entry that runs demo/teams-acp, which the team selector switches to. */
export const TEAM_AGENT_ID = "teams";

export function isTeamAgent(agent: AgentConfig | { id: string }): boolean {
  return agent.id === TEAM_AGENT_ID;
}

/** The agents the plain Agent picker offers: every one except the team agent and the factory
 * agent, which each get their own card and picker(s) instead. */
export function singleAgents(agents: AgentConfig[]): AgentConfig[] {
  return agents.filter((agent) => !isTeamAgent(agent) && !isFactoryAgent(agent));
}

/** The team the session is on, as the team agent reports it. */
export function currentTeamId(
  configOptions: SessionConfigOption[] | null | undefined,
): string | undefined {
  const option = configOptions?.find((o) => o.id === TEAM_CONFIG_ID && o.type === "select");
  return option?.type === "select" ? option.currentValue : undefined;
}

/**
 * The team to send with session/set_config_option, or undefined when there is nothing to do.
 * Used after a session starts, so the team the user picked outlives a reconnect or a new
 * session: the agent always starts a session on its first team.
 */
export function teamToApply(
  configOptions: SessionConfigOption[] | null | undefined,
  selectedTeamId: string | undefined,
): string | undefined {
  if (!selectedTeamId) return undefined;
  const current = currentTeamId(configOptions);
  return current === undefined || current === selectedTeamId ? undefined : selectedTeamId;
}
