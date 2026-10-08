import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import type {
  AgentType,
  NewioConfigOptions,
  NewioOption,
  NewioRuntime,
} from "../../backend/src/newio/contract.ts";
import type { ConfigChange } from "../teams-acp/session-config.ts";
import {
  EFFORT_CONFIG_ID,
  findConfigOption,
  MODEL_CONFIG_ID,
  matchConfigValue,
} from "../teams-acp/session-config.ts";

type SelectOption = NonNullable<ReturnType<typeof findConfigOption>>;

/** What a session should run on; null leaves that choice to the session and its program */
export interface Wanted {
  model: string | null;
  effort: string | null;
}

/** What a wanted value turned into: programs name the same model their own way */
export interface Settled {
  want: string;
  got: string | null;
}

/** The model a conversation's owner picked wins over the agent's; effort is the agent's alone */
export function wantedChoices(
  runtime: Pick<NewioRuntime, "model" | "effort"> | null | undefined,
  pick: string | null,
): Wanted {
  return { model: pick ?? runtime?.model ?? null, effort: runtime?.effort ?? null };
}

export function modelOption(options: SessionConfigOption[]): SelectOption | undefined {
  return findConfigOption(options, MODEL_CONFIG_ID, "model");
}

/** Claude Code and OpenCode call it `effort`, Codex `reasoning_effort`: the category is shared */
export function effortOption(options: SessionConfigOption[]): SelectOption | undefined {
  return findConfigOption(options, EFFORT_CONFIG_ID, "thought_level");
}

/**
 * The change that puts an option on what is wanted, or nothing when it is there already.
 * `missing` says the program offers the option but nothing like the wanted value.
 */
export function choiceChange(
  option: SelectOption | undefined,
  want: string | null,
  settled: Settled | null,
): { change?: ConfigChange; missing?: boolean } {
  if (!option || !want) return {};
  // Asked for before, and still where that left it: asking again would change nothing
  if (settled?.want === want && settled.got === option.currentValue) return {};
  const value = matchConfigValue(option, want);
  if (value === undefined) return { missing: true };
  if (value === option.currentValue) return {};
  return { change: { configId: option.id, value } };
}

/** Past this many, the models aren't reported: OpenCode behind a gateway offers thousands */
export const MAX_LISTED_MODELS = 300;

/**
 * The models an agent type chooses between, where its program offers far more than anyone picks
 * from: this setup's OpenCode agents run on one of two gateway routes.
 */
export const MODEL_SHORTLIST: Partial<Record<AgentType, string[]>> = {
  opencode: ["omniroute/omini-unlimited", "9router/9router-unlimited"],
};

function flatten(option: SelectOption | undefined): NewioOption[] {
  if (!option) return [];
  return option.options.flatMap((entry) =>
    "group" in entry
      ? entry.options.map((o) => ({ value: o.value, name: o.name }))
      : [{ value: entry.value, name: entry.name }],
  );
}

/**
 * What the Runtime tab lists, from a session's options: the models, and the effort levels of the
 * model that session is on. Levels of other models are kept from what earlier sessions showed.
 * A shortlist narrows the models to those of it the program offers, in its order.
 */
export function reportedOptions(
  previous: NewioConfigOptions | null,
  options: SessionConfigOption[],
  shortlist: string[] = [],
): NewioConfigOptions | null {
  const model = modelOption(options);
  if (!model) return previous;
  const offered = flatten(model);
  const short = shortlist.flatMap((value) => offered.filter((o) => o.value === value));
  // None of the shortlist on offer (another gateway, say): the program's own list stands
  const models = short.length > 0 ? short : offered;
  // A gateway's whole catalogue is no list to pick from: the tab takes a typed name instead
  if (models.length > MAX_LISTED_MODELS) return { models: [], efforts: {} };
  const efforts: Record<string, NewioOption[]> = {};
  for (const { value } of models) {
    const levels =
      value === model.currentValue ? flatten(effortOption(options)) : previous?.efforts[value];
    if (levels) efforts[value] = levels;
  }
  return { models, efforts };
}
