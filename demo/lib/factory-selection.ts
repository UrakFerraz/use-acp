import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { ADW_CONFIG_ID, ROSTER_CONFIG_ID } from "../software-factory-acp/adw-catalog.ts";
import type { AgentConfig } from "./agents.ts";

/** The demo entry that runs demo/software-factory-acp, which the ADW and roster pickers switch to. */
export const FACTORY_AGENT_ID = "software-factory";

export function isFactoryAgent(agent: AgentConfig | { id: string }): boolean {
  return agent.id === FACTORY_AGENT_ID;
}

function currentSelectValue(
  configOptions: SessionConfigOption[] | null | undefined,
  configId: string,
): string | undefined {
  const option = configOptions?.find((o) => o.id === configId && o.type === "select");
  return option?.type === "select" ? option.currentValue : undefined;
}

/**
 * The value to send with session/set_config_option, or undefined when there is nothing to do.
 * Used after a session starts, so the pick outlives a reconnect or a new session: the agent
 * always starts a session on its first ADW/roster.
 */
function valueToApply(
  configOptions: SessionConfigOption[] | null | undefined,
  configId: string,
  selectedValue: string | undefined,
): string | undefined {
  if (!selectedValue) return undefined;
  const current = currentSelectValue(configOptions, configId);
  return current === undefined || current === selectedValue ? undefined : selectedValue;
}

/** The ADW the session is on, as the factory agent reports it. */
export function currentAdwId(
  configOptions: SessionConfigOption[] | null | undefined,
): string | undefined {
  return currentSelectValue(configOptions, ADW_CONFIG_ID);
}

/** The ADW to send with session/set_config_option, or undefined when there is nothing to do. */
export function adwToApply(
  configOptions: SessionConfigOption[] | null | undefined,
  selectedAdwId: string | undefined,
): string | undefined {
  return valueToApply(configOptions, ADW_CONFIG_ID, selectedAdwId);
}

/** The roster the session is on, as the factory agent reports it. */
export function currentRosterId(
  configOptions: SessionConfigOption[] | null | undefined,
): string | undefined {
  return currentSelectValue(configOptions, ROSTER_CONFIG_ID);
}

/** The roster to send with session/set_config_option, or undefined when there is nothing to do. */
export function rosterToApply(
  configOptions: SessionConfigOption[] | null | undefined,
  selectedRosterId: string | undefined,
): string | undefined {
  return valueToApply(configOptions, ROSTER_CONFIG_ID, selectedRosterId);
}
