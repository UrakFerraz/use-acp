import type { NewioConfigOptions, NewioOption } from "../../../backend/src/newio/contract.ts";

/** The select value that stands for "nothing set": Radix has no empty item value */
export const NOT_SET = "__not_set__";

/** A list with the saved value added when it isn't there: saved before the program reported it */
export function withSaved(options: NewioOption[], saved: string | null): NewioOption[] {
  if (!saved || options.some((option) => option.value === saved)) return options;
  // Saved before the program reported it, or typed by hand: keep it selectable
  return [...options, { value: saved, name: saved }];
}

/** The models the Runtime tab lists: what the program offered, plus the saved one */
export function modelChoices(
  reported: NewioConfigOptions | null | undefined,
  saved: string | null,
): NewioOption[] {
  return withSaved(reported?.models ?? [], saved);
}

/**
 * The effort levels to list for a model. Programs build them from the model in use, so with no
 * model set (each session on its own) every level seen is offered.
 */
export function effortChoices(
  reported: NewioConfigOptions | null | undefined,
  model: string | null,
  saved: string | null,
): NewioOption[] {
  const efforts = reported?.efforts ?? {};
  const known = model ? efforts[model] : undefined;
  const levels = known ?? uniqueByValue(Object.values(efforts).flat());
  return withSaved(levels, saved);
}

function uniqueByValue(options: NewioOption[]): NewioOption[] {
  const seen = new Set<string>();
  return options.filter((option) => !seen.has(option.value) && seen.add(option.value));
}
