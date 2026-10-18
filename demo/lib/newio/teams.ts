import type { NewioConversation } from "../../../backend/src/newio/contract.ts";
import { conversationTitle } from "./conversation.ts";

/**
 * The conversations an agent can be put in from the Agents area: the viewer's groups, then
 * their Work Sessions, each by title. DMs never take more people.
 */
export function teamConversations(
  conversations: NewioConversation[],
  viewerId: string,
): NewioConversation[] {
  const rank = (conversation: NewioConversation) => (conversation.kind === "group" ? 0 : 1);
  return conversations
    .filter((conversation) => conversation.kind !== "dm")
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        conversationTitle(a, viewerId).localeCompare(conversationTitle(b, viewerId)),
    );
}

/** Whether an agent is one of a conversation's members */
export function inTeam(conversation: NewioConversation, agentId: string): boolean {
  return conversation.members.some((member) => member.id === agentId);
}

/** How many are in a conversation, and whether it's a Work Session */
export function teamSize(conversation: NewioConversation): string {
  const count = conversation.members.length;
  const members = `${count} ${count === 1 ? "member" : "members"}`;
  return conversation.kind === "work_session" ? `Work Session · ${members}` : members;
}
