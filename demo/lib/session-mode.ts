import type {
  SessionConfigOption,
  SessionConfigSelectGroup,
  SessionConfigSelectOption,
  SessionModeState,
} from "@agentclientprotocol/sdk";

/**
 * Agents such as OpenCode expose their modes (build, plan, ...) only as a "mode" session
 * config option instead of the legacy `modes` field. Map it to the legacy shape so the
 * composer's mode picker can show it; changes go through session/set_config_option.
 */
export function modeFromConfigOptions(
  configOptions: SessionConfigOption[] | null | undefined,
): { configId: string; state: SessionModeState } | undefined {
  const option = configOptions?.find(
    (o) => o.type === "select" && (o.category === "mode" || (!o.category && o.id === "mode")),
  );
  if (!option || option.type !== "select") return undefined;
  const entries: Array<SessionConfigSelectOption | SessionConfigSelectGroup> = option.options;
  const values = entries.flatMap((entry) => ("group" in entry ? entry.options : [entry]));
  return {
    configId: option.id,
    state: {
      currentModeId: option.currentValue,
      availableModes: values.map((v) => ({
        id: v.value,
        name: v.name,
        description: v.description,
      })),
    },
  };
}
