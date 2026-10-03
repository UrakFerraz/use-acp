import type { NewioLiveState } from "./contract.ts";

/**
 * What the connector last reported about each running agent, kept in memory only: it is
 * worthless after a restart (the connector reports again), and changes too often to store.
 * Also remembers which conversation each session is answering right now, which tools such as
 * `upload_attachment_to_current_conversation` need.
 */
export class LiveStore {
  readonly #states = new Map<string, NewioLiveState>();
  readonly #current = new Map<string, string | null>();

  get(agentId: string): NewioLiveState | undefined {
    return this.#states.get(agentId);
  }

  /** Stores a report and returns which conversations started and stopped being worked on */
  set(agentId: string, state: NewioLiveState | null): { started: string[]; stopped: string[] } {
    const before = workingIn(this.#states.get(agentId));
    if (state) this.#states.set(agentId, state);
    else this.#states.delete(agentId);
    const after = workingIn(state ?? undefined);
    return {
      started: [...after].filter((id) => !before.has(id)),
      stopped: [...before].filter((id) => !after.has(id)),
    };
  }

  /** The (agent, conversation) pairs being worked on, for a fresh page's "is working" lines */
  working(): Array<{ agent_id: string; conversation_id: string }> {
    const pairs: Array<{ agent_id: string; conversation_id: string }> = [];
    for (const [agentId, state] of this.#states) {
      for (const id of workingIn(state)) pairs.push({ agent_id: agentId, conversation_id: id });
    }
    return pairs;
  }

  setCurrent(agentId: string, routeKey: string, conversationId: string | null): void {
    this.#current.set(`${agentId} ${routeKey}`, conversationId);
  }

  current(agentId: string, routeKey: string): string | null {
    return this.#current.get(`${agentId} ${routeKey}`) ?? null;
  }
}

function workingIn(state: NewioLiveState | undefined): Set<string> {
  const ids = new Set<string>();
  for (const session of state?.sessions ?? []) {
    if (
      session.conversation_id &&
      (session.status === "working" || session.status === "waiting_permission")
    ) {
      ids.add(session.conversation_id);
    }
  }
  return ids;
}
