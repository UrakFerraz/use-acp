import type {
  SessionConfigOption,
  SessionConfigSelectGroup,
  SessionConfigSelectOption,
} from "@agentclientprotocol/sdk";
import { isModelOption } from "./model-allowlist.js";

/**
 * Model, effort and fast mode only exist inside a session, so the demo keeps two things per agent:
 * the options it last saw (to show the choices with no session open) and the values the user
 * picked (applied to the agent's next new session). The pure parts of that live here.
 */

/** configId to the value picked for it */
export type SavedConfig = Record<string, string | boolean>;
export type SavedConfigs = Record<string, SavedConfig>;
export type SeenOptions = Record<string, SessionConfigOption[]>;

export interface ConfigChange {
  configId: string;
  value: string | boolean;
}

const SAVED_KEY = "acp-demo:config-by-agent";
const SEEN_KEY = "acp-demo:options-by-agent";

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

type Entry = SessionConfigSelectOption | SessionConfigSelectGroup;

function flatten(entries: Entry[]): SessionConfigSelectOption[] {
  return entries.flatMap((entry) => ("group" in entry ? entry.options : [entry]));
}

/** Whether the option can take this value: a listed choice for a select, a boolean for a switch. */
function accepts(option: SessionConfigOption, value: string | boolean): boolean {
  if (option.type === "select") {
    return typeof value === "string" && flatten(option.options).some((o) => o.value === value);
  }
  if (option.type === "boolean") return typeof value === "boolean";
  return false;
}

/** The options as they would read with the saved values in place of the current ones. */
export function withSavedValues(
  options: SessionConfigOption[],
  saved: SavedConfig | undefined,
): SessionConfigOption[] {
  if (!saved) return options;
  return options.map((option) => {
    const value = saved[option.id];
    if (value === undefined || !accepts(option, value)) return option;
    return { ...option, currentValue: value } as SessionConfigOption;
  });
}

/** What still has to be sent for a session to match the saved values. Unknown choices are skipped. */
export function configChangesToApply(
  options: SessionConfigOption[],
  saved: SavedConfig | undefined,
): ConfigChange[] {
  if (!saved) return [];
  const changes: ConfigChange[] = [];
  for (const option of options) {
    const value = saved[option.id];
    if (value === undefined || value === option.currentValue || !accepts(option, value)) continue;
    changes.push({ configId: option.id, value });
  }
  return changes;
}

/** The name of the model in use, as the agent labels it, or null when there is no model option. */
export function currentModelName(options: SessionConfigOption[] | null | undefined): string | null {
  const option = options?.find((o) => o.type === "select" && isModelOption(o));
  if (option?.type !== "select") return null;
  return flatten(option.options).find((o) => o.value === option.currentValue)?.name ?? null;
}

// ---------------------------------------------------------------------------
// Storage. Blocked or full storage is normal, so nothing here throws.
// ---------------------------------------------------------------------------

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readObject(key: string, store: Store | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(key) ?? "{}");
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function write(key: string, value: unknown, store: Store | null) {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {}
}

export function readSavedConfigs(store: Store | null = defaultStore()): SavedConfigs {
  const saved: SavedConfigs = {};
  for (const [agentId, values] of Object.entries(readObject(SAVED_KEY, store))) {
    if (typeof values !== "object" || values === null || Array.isArray(values)) continue;
    const config: SavedConfig = {};
    for (const [configId, value] of Object.entries(values)) {
      if (typeof value === "string" || typeof value === "boolean") config[configId] = value;
    }
    saved[agentId] = config;
  }
  return saved;
}

export function storeSavedConfigs(saved: SavedConfigs, store: Store | null = defaultStore()) {
  write(SAVED_KEY, saved, store);
}

function isOption(value: unknown): value is SessionConfigOption {
  if (typeof value !== "object" || value === null) return false;
  const o = value as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.name !== "string") return false;
  if (o.type === "boolean") return typeof o.currentValue === "boolean";
  return o.type === "select" && typeof o.currentValue === "string" && Array.isArray(o.options);
}

export function readSeenOptions(store: Store | null = defaultStore()): SeenOptions {
  const seen: SeenOptions = {};
  for (const [agentId, options] of Object.entries(readObject(SEEN_KEY, store))) {
    if (Array.isArray(options)) seen[agentId] = options.filter(isOption);
  }
  return seen;
}

export function storeSeenOptions(seen: SeenOptions, store: Store | null = defaultStore()) {
  write(SEEN_KEY, seen, store);
}
