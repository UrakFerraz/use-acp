/**
 * What the demo remembers about the screen across a reload: which agent, team, workflow and config
 * were picked, which view was open, and the session each agent was last on (so the reloaded page
 * reopens it, and a running turn, through the hub). Storage can be blocked or full, so nothing here
 * throws, and a stored value that no longer names something real is dropped rather than trusted.
 */

const KEY = "acp-demo:ui-state";

export type RememberedView = "chat" | "observability" | "guardian";
const VIEWS: RememberedView[] = ["chat", "observability", "guardian"];

export interface UiState {
  agentId?: string;
  teamId?: string;
  adwId?: string;
  configId?: string;
  view?: RememberedView;
  /** agent id to the session it was last on */
  lastSessionByAgent: Record<string, string>;
}

/** Ids that exist now; anything remembered outside them is forgotten. */
export interface KnownIds {
  agents: string[];
  teams: string[];
  adws: string[];
  configs: string[];
}

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

const known = (value: unknown, ids: string[]): string | undefined =>
  typeof value === "string" && ids.includes(value) ? value : undefined;

export function readUiState(ids: KnownIds, store: Store | null = defaultStore()): UiState {
  const empty: UiState = { lastSessionByAgent: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(store?.getItem(KEY) ?? "null");
  } catch {
    return empty;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return empty;
  const raw = parsed as Record<string, unknown>;

  const last: Record<string, string> = {};
  if (typeof raw.lastSessionByAgent === "object" && raw.lastSessionByAgent !== null) {
    for (const [agent, session] of Object.entries(raw.lastSessionByAgent)) {
      if (ids.agents.includes(agent) && typeof session === "string" && session) {
        last[agent] = session;
      }
    }
  }
  return {
    agentId: known(raw.agentId, ids.agents),
    teamId: known(raw.teamId, ids.teams),
    adwId: known(raw.adwId, ids.adws),
    configId: known(raw.configId, ids.configs),
    view: VIEWS.find((view) => view === raw.view),
    lastSessionByAgent: last,
  };
}

/** Merges `patch` into what is stored. `lastSessionByAgent` entries merge; the rest replace. */
export function writeUiState(
  patch: Partial<Omit<UiState, "lastSessionByAgent">> & {
    lastSessionByAgent?: Record<string, string>;
  },
  store: Store | null = defaultStore(),
): void {
  try {
    let current: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(store?.getItem(KEY) ?? "null");
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        current = parsed as Record<string, unknown>;
      }
    } catch {}
    const { lastSessionByAgent, ...rest } = patch;
    const previous =
      typeof current.lastSessionByAgent === "object" && current.lastSessionByAgent !== null
        ? (current.lastSessionByAgent as Record<string, string>)
        : {};
    store?.setItem(
      KEY,
      JSON.stringify({
        ...current,
        ...rest,
        lastSessionByAgent: { ...previous, ...(lastSessionByAgent ?? {}) },
      }),
    );
  } catch {}
}

/** Forgets what an agent was last on, when that session is gone. */
export function forgetLastSession(
  agentId: string,
  sessionId: string,
  store: Store | null = defaultStore(),
): void {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(KEY) ?? "null");
    if (typeof parsed !== "object" || parsed === null) return;
    const current = parsed as { lastSessionByAgent?: Record<string, string> };
    if (current.lastSessionByAgent?.[agentId] !== sessionId) return;
    const { [agentId]: _, ...rest } = current.lastSessionByAgent;
    store?.setItem(KEY, JSON.stringify({ ...current, lastSessionByAgent: rest }));
  } catch {}
}
