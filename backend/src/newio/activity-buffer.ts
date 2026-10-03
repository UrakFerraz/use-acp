import type { NewioActivity } from "./contract.ts";

/** How much of an agent's recent activity a Peek window that just opened can still see */
export const ACTIVITY_LIMIT = 500;

/**
 * The last things each running agent did, kept in memory: a ring per agent, so a Peek window
 * opened mid-task has the story so far and then follows it live. Nothing here is stored; it is
 * gone when the backend restarts, and that is fine.
 */
export class ActivityBuffer {
  readonly #items = new Map<string, NewioActivity[]>();
  readonly #limit: number;

  constructor(limit = ACTIVITY_LIMIT) {
    this.#limit = limit;
  }

  push(agentId: string, items: NewioActivity[]): void {
    if (items.length === 0) return;
    const next = [...(this.#items.get(agentId) ?? []), ...items];
    this.#items.set(agentId, next.length > this.#limit ? next.slice(-this.#limit) : next);
  }

  /** Oldest first */
  list(agentId: string): NewioActivity[] {
    return this.#items.get(agentId) ?? [];
  }

  clear(agentId: string): void {
    this.#items.delete(agentId);
  }
}
