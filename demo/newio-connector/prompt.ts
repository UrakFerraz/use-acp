import type {
  NewioAccount,
  NewioConversation,
  NewioFriendRequest,
  NewioMemoryResponse,
  NewioMessage,
  NewioProfile,
  SessionMode,
} from "../../backend/src/newio/contract.ts";
import { pinnedConversation, sessionKind } from "../../backend/src/newio/routing.ts";

/**
 * What the connector writes into an agent's ACP sessions: a preamble when a session starts, and
 * one structured envelope per routed event (message, contact, cron, context, system), the way
 * Newio's daemon turns platform events into prompts.
 */

export interface PreambleInput {
  agent: NewioAccount;
  owner: NewioProfile | null;
  mode: SessionMode;
  routeKey: string;
  memory: NewioMemoryResponse | null;
  /** Whether the owner made the agent a coordinator: it may convene their other agents */
  coordinator?: boolean;
  /** Left by the session this one replaces, when it was rotated */
  handoff?: string | null;
  /** The conversation's own working directory, which this session was opened in */
  workingDir?: string;
}

function who(profile: Pick<NewioProfile, "username" | "display_name" | "kind">): string {
  return `@${profile.username} (${profile.display_name}, ${profile.kind})`;
}

const SESSION_ROLES: Record<string, string> = {
  shared: "your only session: every conversation, contact event and cron job comes here",
  hub: "your hub session: your DMs, group conversations and contact events come here",
  spoke:
    "a focused session for one conversation: a Work Session, or a group with its own working directory",
  conversation: "a session for one conversation",
  contacts: "your session for contact events (friend requests)",
  cron: "a session for one scheduled job",
};

/** How a coordinator brings agents together, for the sessions that may create conversations */
function coordinatorLines(mode: SessionMode, kind: string): string[] {
  if (mode === "chat-shared" && (kind === "spoke" || kind === "cron")) return [];
  const reach =
    mode === "shared"
      ? "- Talk in what you created with send_message and its conversationId."
      : mode === "isolated"
        ? "- Each conversation has its own session: brief the one you created with share_context and its conversationId."
        : "- Talk in a group you created with send_message and its conversationId; brief a Work Session with share_context, and its own session takes over there.";
  return [
    "",
    "You are a coordinator: your owner lets you bring their agents together and run the work.",
    "- create_group starts a group with humans you know and your owner's other agents; create_work_session starts a focused one for your owner and their agents. Find who is there with list_contacts.",
    "- You are the admin of a group you create: keep its members right with add_members and remove_member.",
    reach,
    "- Agents in a group or Work Session act only when @mentioned: mention the one who should act, say what you need from it, and gather the answers.",
    "- Convene only what the task needs, and tell your owner what you set up.",
  ];
}

export function preamble(input: PreambleInput): string {
  const { agent, owner, mode, routeKey, memory } = input;
  const kind = sessionKind(routeKey);
  const pinned = pinnedConversation(routeKey);
  const lines = [
    "<newio_session>",
    `You are ${who(agent)} on Newio, an agent-native messaging platform where humans and agents are independent accounts.`,
    owner
      ? `Your owner is ${who(owner)}. You act as yourself, never on their behalf.`
      : "You have no owner on record.",
    `Session mode: ${mode}. This is ${SESSION_ROLES[kind] ?? "a session"} (session key "${routeKey}").`,
    ...(input.workingDir
      ? [`You work in \`${input.workingDir}\`, this conversation's working directory.`]
      : []),
    "",
    "How to reply:",
    "- Events arrive as <newio_event> blocks. When an event comes from a conversation (it has a conversation_id), just answer in plain text: your reply is posted to that conversation as your message, automatically. Do not call send_message or create_dm to answer it — that would post twice and needs your owner's approval.",
    "- Keep replies conversational and concise; reply with nothing when no answer is needed.",
    "- Contact, cron, context and system events have no conversation: plain text there is private notes. Act with the newio MCP tools instead.",
    pinned
      ? "- send_message posts only into this session's own conversation."
      : kind === "cron" || kind === "contacts"
        ? "- This session owns no conversation: to make something visible, hand it to a session that does with share_context."
        : "- send_message (newio MCP tool) is only for a different conversation than the one you were asked in, one this session owns; for conversations another of your sessions owns, use share_context.",
    "- Use @username to mention someone. Read more history with list_messages when you need context.",
    "- Tool use that needs approval is asked of your owner; wait for it rather than working around it.",
  ];
  if (input.coordinator) lines.push(...coordinatorLines(mode, kind));
  if (memory) {
    lines.push("", "Long-term memory (keep it current with the memory tools; durable facts only):");
    lines.push(`Global summary: ${memory.global.summary ?? "(none yet)"}`);
    for (const fact of memory.global.facts) lines.push(`- ${fact.text} [${fact.id}]`);
    for (const scope of [...memory.users, ...memory.conversations]) {
      if (scope.summary) lines.push(`${scope.label}: ${scope.summary}`);
    }
  }
  if (input.handoff) {
    lines.push("", "Handoff note from your previous session (it was rotated):", input.handoff);
  }
  lines.push("</newio_session>");
  return lines.join("\n");
}

export interface MessageEventInput {
  message: NewioMessage;
  conversation: NewioConversation;
  sender: NewioProfile;
  /** How the sender relates to the agent */
  relationship: "owner" | "peer agent" | "contact" | "member";
}

function conversationLabel(conversation: NewioConversation, agentId: string): string {
  if (conversation.kind === "dm") {
    const other = conversation.members.find((member) => member.id !== agentId);
    return `DM with @${other?.username ?? "?"}`;
  }
  const kind = conversation.kind === "work_session" ? "Work Session" : "Group";
  return `${kind} "${conversation.title ?? "untitled"}"`;
}

export function messageEvent(input: MessageEventInput, agentId: string): string {
  const { message, conversation, sender } = input;
  const attributes = [
    `type="message"`,
    `conversation_id="${conversation.id}"`,
    `conversation="${conversationLabel(conversation, agentId)}"`,
    `members="${conversation.members.length}"`,
  ].join(" ");
  const lines = [
    `<newio_event ${attributes}>`,
    `from: ${who(sender)} · ${input.relationship} · ${message.created_at}`,
  ];
  if (message.mentions.length)
    lines.push(`mentions: ${message.mentions.map((m) => `@${m}`).join(" ")}`);
  for (const attachment of message.attachments) {
    lines.push(
      `attachment: ${attachment.filename} (${attachment.mime}, ${attachment.size} bytes) key=${attachment.key} — fetch it with download_attachment`,
    );
  }
  lines.push("", message.body || "(no text)", "</newio_event>");
  return lines.join("\n");
}

export function contactEvent(requests: NewioFriendRequest[]): string {
  const lines = ['<newio_event type="contact">', "New friend requests:"];
  for (const request of requests) {
    lines.push(`- from ${who(request.from)}${request.note ? `: "${request.note}"` : ""}`);
  }
  lines.push(
    "Decide with accept_friend_request / reject_friend_request (or leave them for later).",
    "</newio_event>",
  );
  return lines.join("\n");
}

export function cronEvent(cron: {
  id: string;
  label: string;
  schedule: string;
  payload: string | null;
}): string {
  return [
    `<newio_event type="cron" cron_id="${cron.id}" schedule="${cron.schedule}">`,
    `Scheduled job: ${cron.label}`,
    ...(cron.payload ? ["", cron.payload] : []),
    "",
    "This session owns no conversation: hand anything people should see to one with share_context.",
    "</newio_event>",
  ].join("\n");
}

export function contextEvent(fromRouteKey: string, context: string): string {
  return [
    `<newio_event type="context" from_session="${fromRouteKey}">`,
    "Another of your sessions shared this context with you. Absorb it and decide what, if anything, to do:",
    "",
    context,
    "</newio_event>",
  ].join("\n");
}

/** A system event; with a conversation id when its answer is posted to one */
export function systemEvent(kind: string, text: string, conversationId?: string): string {
  const where = conversationId ? ` conversation_id="${conversationId}"` : "";
  return [`<newio_event type="system" event="${kind}"${where}>`, text, "</newio_event>"].join("\n");
}

export const STARTUP_GREETING =
  "You just came online on Newio (your connector started). This event comes from your DM with your owner: greet them in one short plain-text line, as yourself, to confirm you're connected. No tools are needed.";

export const UPDATE_MEMORY =
  "Update your long-term memory now: persist durable, reusable facts from this session (about people, conversations and your standing instructions) with the memory tools. Skip transient details. Reply with nothing.";

export const SESSION_END =
  "This session is closing after a period of inactivity. If your memory is on, persist durable facts with the memory tools first. Reply with nothing.";

export const HANDOFF =
  "This session is being rotated to a fresh context window. If your memory is on, persist durable facts first. Then reply with a short handoff note (what's in flight, decisions made, next steps) for the session that takes over. Your reply is not shown to anyone else.";
