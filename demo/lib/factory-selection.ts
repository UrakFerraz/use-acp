import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { ADW_CONFIG_ID, CONFIG_CONFIG_ID } from "../software-factory-acp/adw-catalog.ts";
import type { AgentConfig } from "./agents.ts";

/** The demo entry that runs demo/software-factory-acp, which the ADW and config pickers switch to. */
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
 * always starts a session on its default ADW/config.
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

/** The config (roster) the session is on, as the factory agent reports it. */
export function currentConfigId(
  configOptions: SessionConfigOption[] | null | undefined,
): string | undefined {
  return currentSelectValue(configOptions, CONFIG_CONFIG_ID);
}

/** The config to send with session/set_config_option, or undefined when there is nothing to do. */
export function configToApply(
  configOptions: SessionConfigOption[] | null | undefined,
  selectedConfigId: string | undefined,
): string | undefined {
  return valueToApply(configOptions, CONFIG_CONFIG_ID, selectedConfigId);
}
