/**
 * What a bridge that keeps agents across page reloads (the demo's `demo/hub`) adds to ACP, as the
 * client sees it. Both names are the hub's; keep them in step with `demo/hub/hub-core.ts`, which a
 * Node process runs and so cannot import them from here.
 */

/** Extension method: resolves when the session's turn in flight ends (or at once if there is none). */
export const HUB_AWAIT_TURN_METHOD = "_use-acp/await_turn";

/** The `_meta` key under which the hub reports a turn on a `session/load` response. */
export const HUB_META_KEY = "use-acp/hub";

export interface HubTurn {
  /** When the turn began, which was before this page did */
  startedAt: number;
  /** Still running, as opposed to finished while no page was attached */
  inFlight: boolean;
}

/** The turn a `session/load` response says the session was in, if the hub is behind it. */
export function hubTurn(response: unknown): HubTurn | null {
  if (typeof response !== "object" || response === null) return null;
  const meta = (response as { _meta?: unknown })._meta;
  if (typeof meta !== "object" || meta === null) return null;
  const hub = (meta as Record<string, unknown>)[HUB_META_KEY];
  if (typeof hub !== "object" || hub === null) return null;
  const turn = (hub as { turn?: unknown }).turn;
  if (typeof turn !== "object" || turn === null) return null;
  const { startedAt, inFlight } = turn as { startedAt?: unknown; inFlight?: unknown };
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return null;
  return { startedAt, inFlight: inFlight !== false };
}

/** A turn's error as the message a timing records: a JSON-RPC error object, or whatever else came. */
export function describeTurnError(error: unknown): string {
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "The turn failed";
}
