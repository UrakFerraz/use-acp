import type { Connection } from "../../src/state/types.js";

/**
 * The agents whose connection has dropped, by the connection states in the store. What the demo
 * knows an agent can do (its capabilities, the sessions it has loaded) belongs to one agent process;
 * once the connection is gone that knowledge is stale, and keeping it makes the next prompt skip the
 * `session/load` that a fresh process needs.
 */
export function droppedAgentIds(
  connections: Record<string, Connection | undefined>,
  agents: Array<{ id: string; wsUrl: string }>,
  customWsUrl: string,
): string[] {
  return agents
    .filter((agent) => {
      const status = connections[agent.id === "custom" ? customWsUrl : agent.wsUrl]?.state.status;
      return status === "disconnected" || status === "error";
    })
    .map((agent) => agent.id);
}
