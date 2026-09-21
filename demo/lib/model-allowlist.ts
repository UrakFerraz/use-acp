import type {
  SessionConfigOption,
  SessionConfigSelectGroup,
  SessionConfigSelectOption,
} from "@agentclientprotocol/sdk";
import { isModelOption } from "../../src/observability.js";

// "provider/model" also allows its variants, sent as "provider/model/<variant>"
export function isAllowedModel(value: string, allowed: string[] | undefined): boolean {
  if (!allowed) return true;
  return allowed.some((id) => value === id || value.startsWith(`${id}/`));
}

// The rule for "which option picks the model" lives in the library, which needs it to label records
export { isModelOption };

/** Drops the model choices an agent is not allowed to use; other options pass through. */
export function restrictModelOptions(
  configOptions: SessionConfigOption[],
  allowed: string[] | undefined,
): SessionConfigOption[] {
  if (!allowed) return configOptions;
  const keep = (o: SessionConfigSelectOption) => isAllowedModel(o.value, allowed);
  return configOptions.map((option) => {
    if (option.type !== "select" || !isModelOption(option)) return option;
    const entries: Array<SessionConfigSelectOption | SessionConfigSelectGroup> = option.options;
    const options = entries.flatMap<SessionConfigSelectOption | SessionConfigSelectGroup>(
      (entry) => {
        if (!("group" in entry)) return keep(entry) ? [entry] : [];
        const inGroup = entry.options.filter(keep);
        return inGroup.length > 0 ? [{ ...entry, options: inGroup }] : [];
      },
    );
    // Filtering keeps the list either all groups or all plain options, as the agent sent it
    return { ...option, options } as SessionConfigOption;
  });
}

/** The session's current model when it is outside the allowlist, else undefined. */
export function disallowedCurrentModel(
  configOptions: SessionConfigOption[] | null | undefined,
  allowed: string[] | undefined,
): string | undefined {
  const model = configOptions?.find(isModelOption);
  if (!model || model.type !== "select") return undefined;
  return isAllowedModel(model.currentValue, allowed) ? undefined : model.currentValue;
}
