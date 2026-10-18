/**
 * Newio's routes, as URL hashes (the same pattern as lib/factory-route.ts):
 *
 *   #/newio                          conversations, none open
 *   #/newio/c/<conversationId>       one conversation
 *   #/newio/contacts                 contacts and friend requests
 *   #/newio/agents[/<agentId>[/<tab>]]  the Agents panel
 *   #/newio/agents/teams             its Teams grid: which agent is in which group
 *   #/newio/settings                 the signed-in account
 *
 * A Peek window has its own hash, which demo/index.ts checks before rendering anything:
 *
 *   #/newio/peek/<agentId>[/c/<conversationId>|/contacts]
 */

/** The Agents panel's Teams grid, in place of an agent id (those are UUIDs, so never this) */
export const TEAMS = "teams";

export const AGENT_TABS = [
  "general",
  "conversations",
  "memory",
  "friend-requests",
  "runtime",
] as const;
export type AgentTab = (typeof AGENT_TABS)[number];

export type NewioRoute =
  | { page: "conversations"; conversationId: string | null }
  | { page: "contacts" }
  | { page: "agents"; agentId: string | null; tab: AgentTab }
  | { page: "settings" };

export type PeekRoute =
  | { agentId: string; page: "conversations"; conversationId: string | null }
  | { agentId: string; page: "contacts" };

const PREFIX = "#/newio";

function parts(hash: string): string[] | null {
  if (hash !== PREFIX && !hash.startsWith(`${PREFIX}/`)) return null;
  try {
    return hash
      .slice(PREFIX.length)
      .split("/")
      .filter(Boolean)
      .map((part) => decodeURIComponent(part));
  } catch {
    // A stray "%" doesn't decode. This runs at page load (demo/index.ts), where throwing
    // would leave a blank page: treat the hash as not ours instead
    return null;
  }
}

/** The route a hash names, or null when it isn't a (non-Peek) Newio hash */
export function parseNewioHash(hash: string): NewioRoute | null {
  const segments = parts(hash);
  if (!segments) return null;
  const [head, id, tab] = segments;
  switch (head) {
    case undefined:
      return { page: "conversations", conversationId: null };
    case "c":
      return { page: "conversations", conversationId: id ?? null };
    case "contacts":
      return { page: "contacts" };
    case "agents":
      return {
        page: "agents",
        agentId: id ?? null,
        tab: AGENT_TABS.find((known) => known === tab) ?? "general",
      };
    case "settings":
      return { page: "settings" };
    case "peek":
      return null;
    default:
      return { page: "conversations", conversationId: null };
  }
}

export function newioHash(route: NewioRoute): string {
  const enc = encodeURIComponent;
  switch (route.page) {
    case "conversations":
      return route.conversationId ? `${PREFIX}/c/${enc(route.conversationId)}` : PREFIX;
    case "contacts":
      return `${PREFIX}/contacts`;
    case "agents":
      if (!route.agentId) return `${PREFIX}/agents`;
      return route.tab === "general"
        ? `${PREFIX}/agents/${enc(route.agentId)}`
        : `${PREFIX}/agents/${enc(route.agentId)}/${route.tab}`;
    case "settings":
      return `${PREFIX}/settings`;
  }
}

export function isPeekHash(hash: string): boolean {
  return parsePeekHash(hash) !== null;
}

export function parsePeekHash(hash: string): PeekRoute | null {
  const segments = parts(hash);
  if (!segments || segments[0] !== "peek" || !segments[1]) return null;
  const [, agentId, page, id] = segments;
  if (page === "contacts") return { agentId, page: "contacts" };
  return { agentId, page: "conversations", conversationId: page === "c" ? (id ?? null) : null };
}

export function peekHash(route: PeekRoute): string {
  const root = `${PREFIX}/peek/${encodeURIComponent(route.agentId)}`;
  if (route.page === "contacts") return `${root}/contacts`;
  return route.conversationId ? `${root}/c/${encodeURIComponent(route.conversationId)}` : root;
}
