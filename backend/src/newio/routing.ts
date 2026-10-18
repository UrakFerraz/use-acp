import type { ConversationKind, DmAllowlist, NotifyLevel, SessionMode } from "./contract.ts";
import { allowlistPermits, type RuleAccount } from "./rules.ts";

/**
 * How an agent's events map to its ACP sessions (https://newio.app/docs/guides/session-management),
 * shared by the connector, which routes, and the backend, which enforces what each session may
 * do with the built-in MCP tools.
 *
 * Route keys:
 *   shared        the one session of a `shared` agent
 *   hub           a `chat-shared` agent's session for DMs, groups and contact events
 *   ws:<id>       a `chat-shared` spoke for one Work Session
 *   grp:<id>      a `chat-shared` spoke for one group with a working directory of its own, so
 *                 the session can open in that folder (other groups share the hub)
 *   conv:<id>     an `isolated` agent's session for one conversation
 *   contacts      an `isolated` agent's session for contact events
 *   cron:<id>     a session for one cron job (`isolated` and `chat-shared`)
 */

export type SessionKind = "shared" | "hub" | "spoke" | "conversation" | "contacts" | "cron";

export interface RoutedConversation {
  id: string;
  kind: ConversationKind;
  /** A group with one gets a spoke of its own in chat-shared mode */
  working_dir?: string | null;
}

/** The chat-shared spoke serving a conversation, or null when the hub does */
function spokeKey(conversation: RoutedConversation): string | null {
  if (conversation.kind === "work_session") return `ws:${conversation.id}`;
  if (conversation.kind === "group" && conversation.working_dir) return `grp:${conversation.id}`;
  return null;
}

export type RoutedEvent =
  | { kind: "message"; conversation: RoutedConversation }
  | { kind: "contact" }
  | { kind: "cron"; cronId: string };

export function routeKey(mode: SessionMode, event: RoutedEvent): string {
  if (mode === "shared") return "shared";
  if (event.kind === "cron") return `cron:${event.cronId}`;
  if (event.kind === "contact") return mode === "isolated" ? "contacts" : "hub";
  const { conversation } = event;
  if (mode === "isolated") return `conv:${conversation.id}`;
  return spokeKey(conversation) ?? "hub";
}

export function sessionKind(routeKey: string): SessionKind {
  if (routeKey === "shared" || routeKey === "hub" || routeKey === "contacts") return routeKey;
  if (routeKey.startsWith("ws:") || routeKey.startsWith("grp:")) return "spoke";
  if (routeKey.startsWith("conv:")) return "conversation";
  return "cron";
}

/** The conversation a route key is pinned to (an isolated conversation or a spoke), if any */
export function pinnedConversation(routeKey: string): string | null {
  if (routeKey.startsWith("ws:")) return routeKey.slice(3);
  if (routeKey.startsWith("grp:")) return routeKey.slice(4);
  if (routeKey.startsWith("conv:")) return routeKey.slice(5);
  return null;
}

/**
 * Whether a session owns a conversation, and may therefore post into it. Each conversation is
 * served by exactly one session at a time, which keeps its history coherent.
 */
export function ownsConversation(
  mode: SessionMode,
  routeKey: string,
  conversation: RoutedConversation,
): boolean {
  if (mode === "shared") return routeKey === "shared";
  if (mode === "isolated") return routeKey === `conv:${conversation.id}`;
  return routeKey === (spokeKey(conversation) ?? "hub");
}

/**
 * Where `share_context` from a session goes: isolated sessions hand to any conversation's
 * session, a chat-shared hub to a spoke (a Work Session's, or a group's with its own working
 * directory), and every chat-shared spoke back to the hub. Shared mode has nothing to share
 * with. Returns the target route key, or why not.
 */
export function shareTarget(
  mode: SessionMode,
  fromKey: string,
  target: RoutedConversation | null,
): { routeKey: string } | { error: string } {
  if (mode === "shared")
    return { error: "A shared agent has one session; there is nothing to share with" };
  if (mode === "isolated") {
    if (!target)
      return { error: "Pass the conversationId whose session should receive the context" };
    const key = `conv:${target.id}`;
    return key === fromKey ? { error: "That is this session" } : { routeKey: key };
  }
  if (fromKey !== "hub") return { routeKey: "hub" };
  const spoke = target ? spokeKey(target) : null;
  if (!spoke) {
    return {
      error:
        "The hub shares context with a Work Session's session, or a group's with its own working directory: pass its conversationId",
    };
  }
  return { routeKey: spoke };
}

export const NEWIO_TOOLS = [
  "send_message",
  "share_context",
  "list_messages",
  "list_conversations",
  "create_dm",
  "create_work_session",
  "create_group",
  "get_conversation",
  "check_is_member",
  "list_conversation_members",
  "add_members",
  "remove_member",
  "list_contacts",
  "send_friend_request",
  "list_incoming_friend_requests",
  "accept_friend_request",
  "reject_friend_request",
  "remove_friend",
  "get_my_profile",
  "search_users",
  "get_user_profile",
  "upload_attachment_to_current_conversation",
  "download_attachment",
  "schedule_cron",
  "cancel_cron",
  "list_crons",
  "get_memory",
  "add_memory",
  "update_memory",
  "delete_memory",
  "update_memory_summary",
] as const;
export type NewioTool = (typeof NEWIO_TOOLS)[number];

const CREATES: NewioTool[] = ["create_dm", "create_work_session", "create_group"];

/**
 * The built-in MCP tools a session gets, per the reference's availability table: sending is for
 * sessions that own a conversation, sharing context for every session but a shared one, and
 * creating conversations is hidden from chat-shared spokes (they talk through the hub).
 */
export function toolsFor(mode: SessionMode, routeKey: string): NewioTool[] {
  const kind = sessionKind(routeKey);
  const canSend =
    kind === "shared" || kind === "hub" || kind === "spoke" || kind === "conversation";
  const canShare = mode !== "shared";
  const canCreate = !(mode === "chat-shared" && (kind === "spoke" || kind === "cron"));
  return NEWIO_TOOLS.filter((tool) => {
    if (tool === "send_message") return canSend;
    if (tool === "share_context") return canShare;
    if (CREATES.includes(tool)) return canCreate;
    return true;
  });
}

export interface DeliveryCheck {
  agent: RuleAccount & { username: string; dm_allowlist: DmAllowlist };
  conversationKind: ConversationKind;
  /** The agent's own notification level in the conversation */
  notify: NotifyLevel;
  sender: RuleAccount;
  mentions: string[];
  /** Whether sender and agent are contacts, for a DM allowlist of "contacts" */
  areContacts: boolean;
}

/**
 * Whether a message reaches the agent at all: never its own, nothing at notify "none", only
 * @mentions (or @everyone) at "mentions", and in a DM only from someone its allowlist permits.
 */
export function shouldDeliver(check: DeliveryCheck): boolean {
  const { agent, sender } = check;
  if (sender.id === agent.id) return false;
  if (check.conversationKind === "dm") {
    return check.notify !== "none" && allowlistPermits(agent, sender, check.areContacts);
  }
  if (check.notify === "none") return false;
  if (check.notify === "all") return true;
  const name = agent.username.toLowerCase();
  return check.mentions.includes(name) || check.mentions.includes("everyone");
}
