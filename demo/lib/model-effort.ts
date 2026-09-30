import type {
  SessionConfigOption,
  SessionConfigSelectGroup,
  SessionConfigSelectOption,
} from "@agentclientprotocol/sdk";
import { isModelOption } from "./model-allowlist.js";

type SelectConfigOption = Extract<SessionConfigOption, { type: "select" }>;
type SelectEntry = SessionConfigSelectOption | SessionConfigSelectGroup;

const LEVELS = ["low", "medium", "high"] as const;
type Level = (typeof LEVELS)[number];

/** Id of the effort option derived from the model ids; changes to it become model changes. */
export const MODEL_EFFORT_CONFIG_ID = "model-effort";

const LEVEL_NAMES: Record<Level, string> = { low: "Low", medium: "Medium", high: "High" };

export function parseModelId(value: string): { base: string; level?: Level } {
  const match = /^(.+)-(low|medium|high)$/.exec(value);
  return match ? { base: match[1] as string, level: match[2] as Level } : { base: value };
}

function flatValues(entries: SelectEntry[]): SessionConfigSelectOption[] {
  return entries.flatMap((entry) => ("group" in entry ? entry.options : [entry]));
}

function findModel(configOptions: SessionConfigOption[]): SelectConfigOption | undefined {
  return configOptions.find(
    (o): o is SelectConfigOption => o.type === "select" && isModelOption(o),
  );
}

// Levels a base model is offered in, low to high
function levelsOf(values: SessionConfigSelectOption[], base: string): Level[] {
  return LEVELS.filter((level) => values.some((v) => v.value === `${base}-${level}`));
}

// One entry per base model, named without the "(High)" suffix, in the order the agent sent them
function collapseVariants(options: SessionConfigSelectOption[]): SessionConfigSelectOption[] {
  const bases = new Map<string, SessionConfigSelectOption>();
  for (const option of options) {
    const { base, level } = parseModelId(option.value);
    if (bases.has(base)) continue;
    const name = level ? option.name.replace(/\s*\((low|medium|high)\)$/i, "") : option.name;
    bases.set(base, { value: base, name, description: level ? undefined : option.description });
  }
  return [...bases.values()];
}

/**
 * Agents such as Antigravity list every effort level as its own model
 * ("gemini-3.1-pro-low", "gemini-3.1-pro-high"). Show those as one model per base plus an
 * effort option, so the sidebar renders a model select and an effort slider.
 * Agents that already send an effort option, or whose model ids carry no level, pass through.
 */
export function splitModelEffort(configOptions: SessionConfigOption[]): SessionConfigOption[] {
  if (configOptions.some((o) => o.category === "thought_level")) return configOptions;
  const model = findModel(configOptions);
  if (!model) return configOptions;
  const entries: SelectEntry[] = model.options;
  const values = flatValues(entries);
  if (!values.some((v) => parseModelId(v.value).level)) return configOptions;

  const current = parseModelId(model.currentValue);
  // The agent sends either all groups or all plain options; keep that shape
  const grouped = entries.filter((entry): entry is SessionConfigSelectGroup => "group" in entry);
  const collapsedModel = {
    ...model,
    currentValue: current.base,
    options:
      grouped.length > 0
        ? grouped.map((group) => ({ ...group, options: collapseVariants(group.options) }))
        : collapseVariants(values),
  } as SessionConfigOption;

  const levels = levelsOf(values, current.base);
  const effort: SessionConfigOption[] = current.level
    ? [
        {
          id: MODEL_EFFORT_CONFIG_ID,
          name: "Effort",
          category: "thought_level",
          type: "select",
          currentValue: current.level,
          options: levels.map((level) => ({ value: level, name: LEVEL_NAMES[level] })),
        },
      ]
    : [];

  return configOptions.flatMap((o) => (o === model ? [collapsedModel, ...effort] : [o]));
}

// The requested level when offered, else the nearest one (the higher on a tie)
function closestLevel(levels: Level[], wanted: Level | undefined): Level | undefined {
  if (!wanted || levels.includes(wanted)) return wanted ?? levels.at(-1);
  const distance = (level: Level) => Math.abs(LEVELS.indexOf(level) - LEVELS.indexOf(wanted));
  return [...levels]
    .reverse()
    .reduce<Level | undefined>(
      (best, level) => (best === undefined || distance(level) < distance(best) ? level : best),
      undefined,
    );
}

/**
 * Turns a change made on the options from {@link splitModelEffort} into the
 * session/set_config_option call the agent understands: a full "<base>-<level>" model id.
 * `configOptions` are the agent's options before splitting.
 */
export function resolveModelEffortChange(
  configOptions: SessionConfigOption[],
  configId: string,
  value: string | boolean,
): { configId: string; value: string | boolean } {
  const model = findModel(configOptions);
  if (!model || typeof value !== "string") return { configId, value };
  const current = parseModelId(model.currentValue);

  if (configId === MODEL_EFFORT_CONFIG_ID) {
    return { configId: model.id, value: `${current.base}-${value}` };
  }
  if (configId !== model.id) return { configId, value };

  const level = closestLevel(levelsOf(flatValues(model.options), value), current.level);
  return { configId, value: level ? `${value}-${level}` : value };
}
