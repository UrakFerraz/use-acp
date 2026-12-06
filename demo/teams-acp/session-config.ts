import type {
  SessionConfigOption,
  SessionConfigSelectGroup,
  SessionConfigSelectOption,
} from "@agentclientprotocol/sdk";

type SelectConfigOption = Extract<SessionConfigOption, { type: "select" }>;

export interface ConfigChange {
  configId: string;
  value: string;
}

function flatValues(option: SelectConfigOption): SessionConfigSelectOption[] {
  const entries: Array<SessionConfigSelectOption | SessionConfigSelectGroup> = option.options;
  return entries.flatMap((entry) => ("group" in entry ? entry.options : [entry]));
}

/** The select option an agent offers under this id, or failing that, this category. */
export function findConfigOption(
  configOptions: SessionConfigOption[] | null | undefined,
  id: string,
  category: string,
): SelectConfigOption | undefined {
  const selects = (configOptions ?? []).filter(
    (option): option is SelectConfigOption => option.type === "select",
  );
  return selects.find((option) => option.id === id) ?? selects.find((o) => o.category === category);
}

/**
 * The value to pick for what a member asked for. Agents name the same model differently
 * ("sonnet", "claude-sonnet-4-5", "Sonnet 4.5"), so an exact id or name wins first and a
 * contained match is the fallback. Nothing matching means: leave the agent's default alone.
 */
export function matchConfigValue(
  option: SelectConfigOption | undefined,
  want: string,
): string | undefined {
  if (!option) return undefined;
  const wanted = want.trim().toLowerCase();
  if (!wanted) return undefined;
  const values = flatValues(option);
  const exact = values.find(
    (v) => v.value.toLowerCase() === wanted || v.name.toLowerCase() === wanted,
  );
  return (
    exact?.value ??
    values.find((v) => v.value.toLowerCase().includes(wanted))?.value ??
    values.find((v) => v.name.toLowerCase().includes(wanted))?.value
  );
}

function change(
  option: SelectConfigOption | undefined,
  want: string | undefined,
): ConfigChange | undefined {
  if (!option || !want) return undefined;
  const value = matchConfigValue(option, want);
  // Already on it: nothing to send
  if (value === undefined || value === option.currentValue) return undefined;
  return { configId: option.id, value };
}

export const MODEL_CONFIG_ID = "model";
export const EFFORT_CONFIG_ID = "effort";

export function modelChange(
  configOptions: SessionConfigOption[] | null | undefined,
  want: string | undefined,
  effort?: string,
): ConfigChange | undefined {
  const option = findConfigOption(configOptions, MODEL_CONFIG_ID, "model");
  if (!option || !want) return undefined;
  const matched = matchConfigValue(option, want);
  // An agent without an effort option (agy) lists each effort as its own model id
  const hasEffortOption = findConfigOption(configOptions, EFFORT_CONFIG_ID, "thought_level");
  const value =
    matched !== undefined && effort && !hasEffortOption
      ? (effortVariant(option, matched, effort) ?? matched)
      : matched;
  if (value === undefined || value === option.currentValue) return undefined;
  return { configId: option.id, value };
}

const VARIANT_LEVELS = ["low", "medium", "high", "xhigh"];

/**
 * For agents whose model ids carry the effort ("gemini-4-neon-low" ... "-xhigh", no effort
 * option): the sibling of `matched` at the wanted level. Above what a model offers, it steps
 * down the ladder (max -> xhigh -> high). Undefined when the model has no such sibling, which
 * keeps the matched id.
 */
function effortVariant(
  option: SelectConfigOption,
  matched: string,
  effort: string,
): string | undefined {
  const wanted = effort.trim().toLowerCase();
  const base = matched.replace(/-(low|medium|high|xhigh)$/, "");
  const values = flatValues(option);
  const ladder = EFFORT_LADDER.includes(wanted)
    ? EFFORT_LADDER.slice(EFFORT_LADDER.indexOf(wanted))
    : [wanted];
  for (const level of ladder) {
    if (!VARIANT_LEVELS.includes(level)) continue;
    const found = values.find((v) => v.value === `${base}-${level}`)?.value;
    if (found) return found;
  }
  return undefined;
}

/**
 * Claude Code builds its effort option from the *current* model's supported levels, so this
 * must run against the options returned after the model was set.
 */
export function effortChange(
  configOptions: SessionConfigOption[] | null | undefined,
  want: string | undefined,
): ConfigChange | undefined {
  const option = findConfigOption(configOptions, EFFORT_CONFIG_ID, "thought_level");
  return change(option, option && want ? offeredEffort(option, want) : want);
}

/** The top of the effort ladder, highest first: a level a model lacks steps down to the next. */
const EFFORT_LADDER = ["max", "xhigh", "high"];

/**
 * What to ask for when a member wants `want`: itself when offered, else the next level down the
 * ladder that is (max -> xhigh -> high), so asking a model without xhigh still gets high rather
 * than the agent's default. Levels below high never step down.
 */
function offeredEffort(option: SelectConfigOption, want: string): string {
  const start = EFFORT_LADDER.indexOf(want.trim().toLowerCase());
  if (start === -1) return want;
  for (const level of EFFORT_LADDER.slice(start)) {
    if (matchConfigValue(option, level) !== undefined) return level;
  }
  return want;
}

/** What a member ended up on, for the line logged after connecting. */
export function currentValues(configOptions: SessionConfigOption[] | null | undefined): {
  model?: string;
  effort?: string;
} {
  return {
    model: findConfigOption(configOptions, MODEL_CONFIG_ID, "model")?.currentValue,
    effort: findConfigOption(configOptions, EFFORT_CONFIG_ID, "thought_level")?.currentValue,
  };
}

/**
 * What a member asked for and didn't get, once its preferences were applied, as log lines. A
 * wish that was met says nothing, however it was matched: a display name ("Gemini 4 Neon
 * (High)") met by its id, or an effort carried in the model id by an agent without an effort
 * option.
 */
export function unmetPreferences(
  configOptions: SessionConfigOption[] | null | undefined,
  model: string | undefined,
  effort: string | undefined,
): string[] {
  const unmet: string[] = [];
  const modelOption = findConfigOption(configOptions, MODEL_CONFIG_ID, "model");
  const effortOption = findConfigOption(configOptions, EFFORT_CONFIG_ID, "thought_level");
  if (model) {
    const on = modelOption?.currentValue ?? "default";
    if (!modelOption) unmet.push(`wanted model "${model}", but the agent offers no model choice`);
    else if (matchConfigValue(modelOption, model) === undefined)
      unmet.push(`wanted model "${model}", which the agent doesn't offer; on "${on}"`);
    else if (modelChange(configOptions, model, effort))
      unmet.push(`wanted model "${model}", agent stayed on "${on}"`);
  }
  if (effort && effortOption) {
    const asked = offeredEffort(effortOption, effort);
    if (matchConfigValue(effortOption, asked) === undefined)
      unmet.push(
        `wanted effort "${effort}", which the agent doesn't offer; on "${effortOption.currentValue}"`,
      );
    else if (effortChange(configOptions, effort))
      unmet.push(`wanted effort "${effort}", agent stayed on "${effortOption.currentValue}"`);
  } else if (effort && !/-(low|medium|high|xhigh)$/.test(modelOption?.currentValue ?? "")) {
    unmet.push(`wanted effort "${effort}", but the agent offers no effort setting`);
  }
  return unmet;
}
