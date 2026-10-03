import type {
  NewioConversation,
  NewioMember,
  NewioProfile,
} from "../../../backend/src/newio/contract.ts";

/** What a conversation is called for this viewer: a DM is named after the other person */
export function conversationTitle(conversation: NewioConversation, viewerId: string): string {
  if (conversation.kind === "dm") {
    const other = conversation.members.find((member) => member.id !== viewerId);
    return other?.display_name ?? "Direct message";
  }
  return conversation.title ?? "Untitled";
}

/** The other person in a DM */
export function dmPeer(conversation: NewioConversation, viewerId: string): NewioMember | undefined {
  return conversation.kind === "dm"
    ? conversation.members.find((member) => member.id !== viewerId)
    : undefined;
}

export interface ConversationSections {
  pinned: NewioConversation[];
  dms: NewioConversation[];
  groups: NewioConversation[];
  workSessions: NewioConversation[];
}

/**
 * The list's sections, newest activity first. A pinned conversation shows under Pinned only,
 * and a search keeps the conversations whose title or member names match.
 */
export function sectionConversations(
  conversations: NewioConversation[],
  viewerId: string,
  query = "",
): ConversationSections {
  const q = query.trim().toLowerCase();
  const matches = (conversation: NewioConversation) =>
    !q ||
    conversationTitle(conversation, viewerId).toLowerCase().includes(q) ||
    conversation.members.some(
      (member) =>
        member.display_name.toLowerCase().includes(q) || member.username.toLowerCase().includes(q),
    );
  const sorted = conversations
    .filter(matches)
    .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at));
  const sections: ConversationSections = { pinned: [], dms: [], groups: [], workSessions: [] };
  for (const conversation of sorted) {
    if (conversation.me.pinned) sections.pinned.push(conversation);
    else if (conversation.kind === "dm") sections.dms.push(conversation);
    else if (conversation.kind === "group") sections.groups.push(conversation);
    else sections.workSessions.push(conversation);
  }
  return sections;
}

/** Every profile a view knows, by id: members of its conversations plus its contacts */
export function profileIndex(
  conversations: NewioConversation[],
  contacts: NewioProfile[],
): Map<string, NewioProfile> {
  const index = new Map<string, NewioProfile>();
  for (const contact of contacts) index.set(contact.id, contact);
  for (const conversation of conversations) {
    for (const member of conversation.members) index.set(member.id, member);
  }
  return index;
}

/** A Work Session with no messages for this long is stale (Newio's usage limits: 14 days) */
export const STALE_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

export function isStale(conversation: NewioConversation, now: number = Date.now()): boolean {
  return (
    conversation.kind === "work_session" &&
    now - Date.parse(conversation.last_message_at) > STALE_AFTER_MS
  );
}

/** A one-line preview of a message for the conversation list */
export function previewLine(conversation: NewioConversation, viewerId: string): string {
  const message = conversation.last_message;
  if (!message) return "";
  const sender = conversation.members.find((member) => member.id === message.sender_id);
  const who = message.sender_id === viewerId ? "You" : (sender?.display_name.split(" ")[0] ?? "");
  if (message.kind === "system") return `${who} ${message.body}`;
  if (message.kind === "permission_request") return `${who}: permission request`;
  // A preview is plain text: drop the markdown marks a message body carries
  const text = message.body
    .replace(/```[\s\S]*?```/g, "[code]")
    .replace(/`|\*\*|~~/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const body = text || (message.attachments.length ? `📎 ${message.attachments[0]?.filename}` : "");
  return conversation.kind === "dm" && message.sender_id !== viewerId ? body : `${who}: ${body}`;
}
