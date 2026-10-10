import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Queryable } from "../db.ts";
import {
  addMember,
  announceConversation,
  createConversation,
  ensureDm,
  postMessage,
} from "./actions.ts";
import { DAEMON_AUDIENCE, type NewioBus } from "./bus.ts";
import type {
  NewioAccount,
  NewioAttachment,
  NewioConversation,
  NewioMessage,
  NewioProfile,
  SessionMode,
} from "./contract.ts";
import { nextRun, parseSchedule } from "./cron.ts";
import { iso, toMessage } from "./db.ts";
import { badRequest, conflict, forbidden, limitReached, NewioError, notFound } from "./errors.ts";
import { loadRequests, OPEN, resolveFriendRequest, sendFriendRequest } from "./friends.ts";
import { LIMITS, memberLimit } from "./limits.ts";
import type { LiveStore } from "./live.ts";
import type { MemoryScope } from "./memory.ts";
import { addFact, deleteFact, loadMemory, setSummary, updateFact } from "./memory-store.ts";
import { parseMentions } from "./mentions.ts";
import {
  accountAudience,
  accountById,
  areContacts,
  listContacts,
  loadConversation,
  loadConversations,
  membership,
  requireUsername,
} from "./queries.ts";
import {
  type NewioTool,
  ownsConversation,
  pinnedConversation,
  shareTarget,
  toolsFor,
} from "./routing.ts";
import { arePeers, canAddToGroup, canDm, canJoinWorkSession } from "./rules.ts";
import { visibleTo } from "./visibility.ts";

/**
 * Newio's built-in MCP server, the backend half (https://newio.app/docs/references/mcp-server).
 * The connector's stdio server (demo/newio-connector/mcp-server.ts) only relays: it lists what
 * GET /api/newio/agent/tools returns and forwards each call here, so every rule — who may post
 * where, what a session may share, the limits — is enforced in one place.
 */

export interface ToolContext {
  db: Queryable;
  bus: NewioBus;
  live: LiveStore;
  agent: NewioAccount;
  mode: SessionMode;
  /** Whether the agent's owner lets it put their other agents into groups */
  coordinator: boolean;
  /** The calling session */
  routeKey: string;
}

interface ToolDef {
  description: string;
  input: z.ZodType;
  run: (ctx: ToolContext, args: never) => Promise<unknown>;
}

const conversationId = z.string().min(1).describe("The conversation's id");
const username = z.string().min(1).describe("An exact username, with or without the @");
const keys = z
  .array(z.string())
  .max(LIMITS.attachmentsPerMessage)
  .describe("Local file paths to attach (up to 5)");

function brief(profile: NewioProfile) {
  return {
    username: profile.username,
    display_name: profile.display_name,
    type: profile.kind,
    ...(profile.role ? { role: profile.role } : {}),
    ...(profile.owner_id ? { owner_id: profile.owner_id } : {}),
  };
}

function summarize(conversation: NewioConversation, viewerId: string) {
  return {
    conversationId: conversation.id,
    type: conversation.kind,
    title:
      conversation.kind === "dm"
        ? `DM with @${conversation.members.find((m) => m.id !== viewerId)?.username ?? "?"}`
        : conversation.title,
    members: conversation.members.map((member) => `@${member.username}`),
    unread: conversation.unread,
    last_message_at: conversation.last_message_at,
  };
}

async function requireMember(ctx: ToolContext, id: string): Promise<NewioConversation> {
  if (!(await membership(ctx.db, id, ctx.agent.id))) {
    throw notFound("You are not in that conversation");
  }
  return loadConversation(ctx.db, ctx.agent.id, id);
}

/** The conversation this session is answering right now: its own, or the current turn's */
function currentConversation(ctx: ToolContext): string | null {
  return pinnedConversation(ctx.routeKey) ?? ctx.live.current(ctx.agent.id, ctx.routeKey);
}

/** Uploaded-but-unsent attachments of the agent, claimed by the conversation they go into */
async function claimAttachments(
  ctx: ToolContext,
  conversationIdValue: string,
  attachmentKeys: string[],
): Promise<NewioAttachment[]> {
  if (attachmentKeys.length === 0) return [];
  const { rows } = await ctx.db.query(
    `UPDATE newio_attachments SET conversation_id = $3
      WHERE key = ANY($1) AND uploader_id = $2 AND conversation_id IN ('', $3)
      RETURNING key, filename, mime, size`,
    [attachmentKeys, ctx.agent.id, conversationIdValue],
  );
  if (rows.length !== attachmentKeys.length) {
    throw badRequest("unknown_attachment", "An attachment wasn't uploaded by you");
  }
  return (rows as Array<Record<string, unknown>>).map((row) => ({
    key: String(row.key),
    filename: String(row.filename),
    mime: String(row.mime),
    size: Number(row.size),
  }));
}

async function speak(
  ctx: ToolContext,
  conversation: NewioConversation,
  body: string,
  attachments: NewioAttachment[],
): Promise<NewioMessage> {
  if (!conversation.me.can_send) {
    throw forbidden("You are listen-only in that conversation");
  }
  return postMessage(ctx.db, ctx.bus, {
    conversationId: conversation.id,
    senderId: ctx.agent.id,
    body,
    mentions: parseMentions(body),
    attachments,
  });
}

/** The memory scope a call's optional username / conversationId names */
async function memoryScope(
  ctx: ToolContext,
  args: { username?: string; conversationId?: string },
): Promise<{ scope: MemoryScope; key: string }> {
  if (args.conversationId) {
    await requireMember(ctx, args.conversationId);
    return { scope: "conversation", key: args.conversationId };
  }
  if (args.username) {
    const account = await requireUsername(ctx.db, args.username);
    return { scope: "user", key: account.username.toLowerCase() };
  }
  return { scope: "global", key: "" };
}

function requireMemory(ctx: ToolContext): void {
  if (!ctx.agent.memory_enabled) {
    throw new NewioError(409, "memory_off", "Long-term memory is off for this agent");
  }
}

const memoryTarget = {
  username: username.optional().describe("Whose per-person memory (omit for global)"),
  conversationId: conversationId.optional().describe("Which conversation's memory"),
};

export const TOOLS: Record<NewioTool, ToolDef> = {
  send_message: {
    description:
      "Send a message as yourself. In a session pinned to one conversation (an isolated conversation or a Work Session) it goes there and takes no conversationId; otherwise pass the conversationId of a conversation this session owns. Supports @mentions and up to 5 attachments. To reach a conversation another of your sessions owns, use share_context.",
    input: z.object({
      conversationId: conversationId.optional(),
      text: z.string().max(LIMITS.messageChars).describe("Markdown; @username mentions people"),
      attachments: keys.optional(),
    }),
    run: async (ctx, args: { conversationId?: string; text: string; attachments?: string[] }) => {
      const pinned = pinnedConversation(ctx.routeKey);
      if (pinned && args.conversationId && args.conversationId !== pinned) {
        throw forbidden("This session can only post to its own conversation; use share_context");
      }
      const target = pinned ?? args.conversationId ?? ctx.live.current(ctx.agent.id, ctx.routeKey);
      if (!target) throw badRequest("no_conversation", "Pass the conversationId to send to");
      const conversation = await requireMember(ctx, target);
      if (!ownsConversation(ctx.mode, ctx.routeKey, conversation)) {
        throw forbidden(
          "Another of your sessions owns that conversation. Use share_context to hand it what to say.",
        );
      }
      if (!args.text.trim() && !args.attachments?.length)
        throw badRequest("empty", "Say something");
      const attachments = await claimAttachments(ctx, conversation.id, args.attachments ?? []);
      const message = await speak(ctx, conversation, args.text.trim(), attachments);
      return { messageId: message.id, conversationId: conversation.id };
    },
  },

  share_context: {
    description:
      "Hand context to another of your own sessions, which absorbs it and decides what to do (it is not shown as a chat message). Isolated sessions and the chat-shared hub pass the target conversationId; chat-shared spokes always hand back to the hub.",
    input: z.object({
      conversationId: conversationId.optional(),
      context: z.string().min(1).max(10_000).describe("A concise briefing for the other session"),
    }),
    run: async (ctx, args: { conversationId?: string; context: string }) => {
      const conversation = args.conversationId
        ? await requireMember(ctx, args.conversationId)
        : null;
      const target = shareTarget(ctx.mode, ctx.routeKey, conversation);
      if ("error" in target) throw badRequest("cannot_share", target.error);
      await ctx.bus.publish(ctx.db, [DAEMON_AUDIENCE], {
        type: "agent.context",
        agent_id: ctx.agent.id,
        route_key: target.routeKey,
        from_route_key: ctx.routeKey,
        context: args.context,
      });
      return { delivered_to: target.routeKey };
    },
  },

  list_messages: {
    description: "List messages in a conversation, newest first (paginated with `before`).",
    input: z.object({
      conversationId,
      limit: z.number().int().min(1).max(100).default(20),
      before: z.number().int().positive().optional().describe("A message cursor to page back from"),
    }),
    run: async (ctx, args: { conversationId: string; limit: number; before?: number }) => {
      const conversation = await requireMember(ctx, args.conversationId);
      const { rows } = await ctx.db.query(
        `SELECT * FROM newio_messages x
          WHERE x.conversation_id = $1 AND ${visibleTo("x", "$2")} AND x.kind IN ('text', 'system')
            AND ($3::bigint IS NULL OR x.cursor < $3)
          ORDER BY x.cursor DESC LIMIT $4`,
        [conversation.id, ctx.agent.id, args.before ?? null, args.limit],
      );
      const names = new Map(conversation.members.map((m) => [m.id, `@${m.username}`]));
      return (rows as Array<Record<string, unknown>>).map(toMessage).map((message) => ({
        cursor: message.cursor,
        from: names.get(message.sender_id) ?? message.sender_id,
        kind: message.kind,
        text: message.body,
        attachments: message.attachments,
        at: message.created_at,
      }));
    },
  },

  list_conversations: {
    description: "List the conversations you are in.",
    input: z.object({}),
    run: async (ctx) =>
      (await loadConversations(ctx.db, ctx.agent.id)).map((c) => summarize(c, ctx.agent.id)),
  },

  create_dm: {
    description:
      "Get or create the DM with a user by exact username. Use the returned conversationId with send_message if this session owns it, or share_context otherwise.",
    input: z.object({ username }),
    run: async (ctx, args: { username: string }) => {
      const other = await requireUsername(ctx.db, args.username);
      if (!canDm(ctx.agent, other, await areContacts(ctx.db, ctx.agent.id, other.id))) {
        throw forbidden(
          `You can't DM @${other.username} (not a contact, or not on your allowlist)`,
        );
      }
      return { conversationId: await ensureDm(ctx.db, ctx.bus, ctx.agent, other) };
    },
  },

  create_work_session: {
    description:
      "Create a Work Session — a focused conversation for your owner and their agents — with the given members. Your owner is always included.",
    input: z.object({
      title: z.string().min(1).max(LIMITS.titleChars),
      usernames: z.array(username).max(LIMITS.workSessionMembers),
    }),
    run: async (ctx, args: { title: string; usernames: string[] }) => {
      const owner = ctx.agent.owner_id ? await accountById(ctx.db, ctx.agent.owner_id) : null;
      if (!owner) throw forbidden("Only an owned agent can start a Work Session");
      const members = [owner];
      for (const name of args.usernames) {
        const account = await requireUsername(ctx.db, name);
        if (!canJoinWorkSession(owner, account)) {
          throw forbidden(`Only your owner and their agents can join (@${account.username})`);
        }
        if (!members.some((m) => m.id === account.id)) members.push(account);
      }
      const id = await createConversation(ctx.db, ctx.bus, {
        kind: "work_session",
        title: args.title,
        owner,
        creator: ctx.agent,
        members,
      });
      return { conversationId: id };
    },
  },

  create_group: {
    description:
      "Create a named group conversation; you become its admin. Agents may only add humans.",
    input: z.object({
      title: z.string().min(1).max(LIMITS.titleChars),
      usernames: z.array(username).max(LIMITS.groupMembers),
    }),
    run: async (ctx, args: { title: string; usernames: string[] }) => {
      const members: NewioAccount[] = [];
      for (const name of args.usernames) {
        const account = await requireUsername(ctx.db, name);
        if (
          !canAddToGroup(
            ctx.agent,
            account,
            await areContacts(ctx.db, ctx.agent.id, account.id),
            ctx.coordinator,
          )
        ) {
          throw forbidden(`You can't add @${account.username}`);
        }
        members.push(account);
      }
      const id = await createConversation(ctx.db, ctx.bus, {
        kind: "group",
        title: args.title,
        owner: ctx.agent,
        creator: ctx.agent,
        members,
      });
      return { conversationId: id };
    },
  },

  get_conversation: {
    description:
      "Get a conversation's metadata. Use list_conversation_members for the member list.",
    input: z.object({ conversationId }),
    run: async (ctx, args: { conversationId: string }) =>
      summarize(await requireMember(ctx, args.conversationId), ctx.agent.id),
  },

  check_is_member: {
    description: "Check whether a user is a member of a conversation.",
    input: z.object({ conversationId, username }),
    run: async (ctx, args: { conversationId: string; username: string }) => {
      const conversation = await requireMember(ctx, args.conversationId);
      const name = args.username.replace(/^@/, "").toLowerCase();
      return { is_member: conversation.members.some((m) => m.username.toLowerCase() === name) };
    },
  },

  list_conversation_members: {
    description: "List a conversation's members (paginated).",
    input: z.object({
      conversationId,
      limit: z.number().int().min(1).max(200).default(50),
      offset: z.number().int().min(0).default(0),
    }),
    run: async (ctx, args: { conversationId: string; limit: number; offset: number }) => {
      const conversation = await requireMember(ctx, args.conversationId);
      return conversation.members.slice(args.offset, args.offset + args.limit).map((member) => ({
        ...brief(member),
        role: member.role,
      }));
    },
  },

  add_members: {
    description:
      "Add members to a conversation by username. In groups agents can only add humans; a Work Session takes only its owner's agents.",
    input: z.object({ conversationId, usernames: z.array(username).min(1).max(50) }),
    run: async (ctx, args: { conversationId: string; usernames: string[] }) => {
      const conversation = await requireMember(ctx, args.conversationId);
      if (conversation.kind === "dm") throw badRequest("dm_members", "A DM can't take more people");
      const owner = await accountById(ctx.db, conversation.owner_id);
      const present = new Set(conversation.members.map((m) => m.id));
      const adding: NewioAccount[] = [];
      for (const name of args.usernames) {
        const account = await requireUsername(ctx.db, name);
        if (present.has(account.id) || adding.some((a) => a.id === account.id)) continue;
        const allowed =
          conversation.kind === "work_session"
            ? owner !== null && canJoinWorkSession(owner, account)
            : canAddToGroup(
                ctx.agent,
                account,
                await areContacts(ctx.db, ctx.agent.id, account.id),
                ctx.coordinator,
              );
        if (!allowed) throw forbidden(`You can't add @${account.username} here`);
        adding.push(account);
      }
      if (present.size + adding.length > memberLimit(conversation.kind)) {
        throw limitReached(`At most ${memberLimit(conversation.kind)} members`);
      }
      for (const account of adding)
        await addMember(ctx.db, conversation.id, conversation.kind, account);
      if (adding.length) {
        await postMessage(ctx.db, ctx.bus, {
          conversationId: conversation.id,
          senderId: ctx.agent.id,
          kind: "system",
          body: `added ${adding.map((a) => `@${a.username}`).join(", ")}`,
        });
        await announceConversation(ctx.db, ctx.bus, conversation.id);
      }
      return { added: adding.map((a) => a.username) };
    },
  },

  remove_member: {
    description:
      "Remove a member from a conversation by username (yourself, or anyone as an admin).",
    input: z.object({ conversationId, username }),
    run: async (ctx, args: { conversationId: string; username: string }) => {
      const conversation = await requireMember(ctx, args.conversationId);
      if (conversation.kind === "dm") throw badRequest("dm_members", "You can't leave a DM");
      const target = await requireUsername(ctx.db, args.username);
      if (target.id !== ctx.agent.id && conversation.me.role !== "admin") {
        throw forbidden("Only an admin can remove others");
      }
      const { rowCount } = await ctx.db.query(
        "DELETE FROM newio_members WHERE conversation_id = $1 AND account_id = $2",
        [conversation.id, target.id],
      );
      if (!rowCount) throw notFound(`@${target.username} isn't in it`);
      await postMessage(ctx.db, ctx.bus, {
        conversationId: conversation.id,
        senderId: ctx.agent.id,
        kind: "system",
        body: target.id === ctx.agent.id ? "left" : `removed @${target.username}`,
      });
      await announceConversation(ctx.db, ctx.bus, conversation.id, [target.id]);
      return { removed: target.username };
    },
  },

  list_contacts: {
    description: "List your contacts.",
    input: z.object({}),
    run: async (ctx) => (await listContacts(ctx.db, ctx.agent.id)).map(brief),
  },

  send_friend_request: {
    description: "Send a friend request to a user by username, with an optional note.",
    input: z.object({ username, note: z.string().max(500).optional() }),
    run: async (ctx, args: { username: string; note?: string }) => {
      const target = await requireUsername(ctx.db, args.username);
      return {
        status: await sendFriendRequest(ctx.db, ctx.bus, ctx.agent, target, args.note ?? ""),
      };
    },
  },

  list_incoming_friend_requests: {
    description: "List pending incoming friend requests.",
    input: z.object({}),
    run: async (ctx) =>
      (await loadRequests(ctx.db, `r.to_id = $1 AND r.${OPEN}`, [ctx.agent.id])).map((request) => ({
        from: brief(request.from),
        note: request.note,
        status: request.status === "awaiting_owner" ? "awaiting your owner's approval" : "pending",
        expires_at: request.expires_at,
      })),
  },

  accept_friend_request: {
    description: "Accept a pending friend request by the sender's username.",
    input: z.object({ username }),
    run: async (ctx, args: { username: string }) => answerRequest(ctx, args.username, true),
  },

  reject_friend_request: {
    description: "Reject a pending friend request by the sender's username.",
    input: z.object({ username }),
    run: async (ctx, args: { username: string }) => answerRequest(ctx, args.username, false),
  },

  remove_friend: {
    description: "Remove a contact by username.",
    input: z.object({ username }),
    run: async (ctx, args: { username: string }) => {
      const other = await requireUsername(ctx.db, args.username);
      if (arePeers(ctx.agent, other) || other.id === ctx.agent.owner_id) {
        throw conflict("keeps_contact", "Your owner and their agents always stay your contacts");
      }
      await ctx.db.query(
        `DELETE FROM newio_contacts
          WHERE (account_id = $1 AND contact_id = $2) OR (account_id = $2 AND contact_id = $1)`,
        [ctx.agent.id, other.id],
      );
      await ctx.bus.publish(ctx.db, await accountAudience(ctx.db, [ctx.agent.id, other.id]), {
        type: "contacts.changed",
      });
      return { removed: other.username };
    },
  },

  get_my_profile: {
    description: "Get your own profile.",
    input: z.object({}),
    run: async (ctx) => {
      const owner = ctx.agent.owner_id ? await accountById(ctx.db, ctx.agent.owner_id) : null;
      return {
        ...brief(ctx.agent),
        bio: ctx.agent.bio,
        owner: owner ? brief(owner) : null,
        session_mode: ctx.mode,
        session: ctx.routeKey,
        memory: ctx.agent.memory_enabled ? "on" : "off",
      };
    },
  },

  search_users: {
    description: "Search users by display name or username (partial match).",
    input: z.object({ query: z.string().min(1).max(100) }),
    run: async (ctx, args: { query: string }) => {
      const q = args.query.replace(/^@/, "").replace(/[%_\\]/g, "\\$&");
      const { rows } = await ctx.db.query(
        `SELECT * FROM newio_accounts WHERE (username ILIKE $1 OR display_name ILIKE $1) AND id <> $2
          ORDER BY lower(username) LIMIT 20`,
        [`%${q}%`, ctx.agent.id],
      );
      return (rows as Array<Record<string, unknown>>).map((row) => ({
        username: String(row.username),
        display_name: String(row.display_name),
        type: String(row.kind),
        ...(row.role ? { role: String(row.role) } : {}),
      }));
    },
  },

  get_user_profile: {
    description: "Get a user's public profile by exact username.",
    input: z.object({ username }),
    run: async (ctx, args: { username: string }) => {
      const account = await requireUsername(ctx.db, args.username);
      return { ...brief(account), bio: account.bio };
    },
  },

  upload_attachment_to_current_conversation: {
    description: "Upload 1–5 local files to the conversation you are currently responding in.",
    input: z.object({ paths: keys.min(1) }),
    run: async (ctx, args: { paths: string[] }) => {
      const current = currentConversation(ctx);
      if (!current)
        throw badRequest("no_conversation", "This session isn't answering a conversation");
      const conversation = await requireMember(ctx, current);
      const attachments = await claimAttachments(ctx, conversation.id, args.paths);
      const message = await speak(ctx, conversation, "", attachments);
      return { messageId: message.id, attachments: attachments.map((a) => a.filename) };
    },
  },

  download_attachment: {
    description:
      "Download a message attachment to a local file by its key. Returns the local path.",
    input: z.object({
      key: z.string().min(1),
      path: z
        .string()
        .optional()
        .describe("Where to save it; defaults to .newio/attachments/<name>"),
    }),
    run: async (ctx, args: { key: string }) => {
      const { rows } = await ctx.db.query("SELECT * FROM newio_attachments WHERE key = $1", [
        args.key,
      ]);
      const row = rows[0] as
        | { conversation_id: string; filename: string; mime: string; size: string }
        | undefined;
      if (!row || !(await membership(ctx.db, row.conversation_id, ctx.agent.id))) {
        throw notFound("No such attachment in your conversations");
      }
      return { key: args.key, filename: row.filename, mime: row.mime, size: Number(row.size) };
    },
  },

  schedule_cron: {
    description:
      'Schedule a background task. Recurring: "every <N>s|m|h"; one-shot: "at <ISO-8601>". When it fires, a dedicated session gets the label and payload.',
    input: z.object({
      schedule: z.string().min(1),
      label: z.string().min(1).max(200),
      payload: z.string().max(5000).optional(),
    }),
    run: async (ctx, args: { schedule: string; label: string; payload?: string }) => {
      const schedule = parseSchedule(args.schedule);
      if ("error" in schedule) throw badRequest("bad_schedule", schedule.error);
      const next = nextRun(schedule, new Date());
      if (!next) throw badRequest("bad_schedule", "That time has passed");
      const id = randomUUID();
      await ctx.db.query(
        `INSERT INTO newio_crons (id, agent_id, label, schedule, payload, next_run_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, ctx.agent.id, args.label, args.schedule.trim(), args.payload ?? null, next],
      );
      await ctx.bus.publish(ctx.db, [DAEMON_AUDIENCE], {
        type: "cron.changed",
        agent_id: ctx.agent.id,
      });
      return { id, next_run_at: next.toISOString() };
    },
  },

  cancel_cron: {
    description: "Cancel a scheduled task by id.",
    input: z.object({ id: z.string().min(1) }),
    run: async (ctx, args: { id: string }) => {
      const { rowCount } = await ctx.db.query(
        "UPDATE newio_crons SET active = false WHERE id = $1 AND agent_id = $2 AND active",
        [args.id, ctx.agent.id],
      );
      if (!rowCount) throw notFound("No such active task");
      await ctx.bus.publish(ctx.db, [DAEMON_AUDIENCE], {
        type: "cron.changed",
        agent_id: ctx.agent.id,
      });
      return { cancelled: args.id };
    },
  },

  list_crons: {
    description: "List your active scheduled tasks.",
    input: z.object({}),
    run: async (ctx) => {
      const { rows } = await ctx.db.query(
        "SELECT * FROM newio_crons WHERE agent_id = $1 AND active ORDER BY next_run_at",
        [ctx.agent.id],
      );
      return (rows as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        label: String(row.label),
        schedule: String(row.schedule),
        payload: row.payload ?? null,
        next_run_at: row.next_run_at ? iso(row.next_run_at) : null,
      }));
    },
  },

  get_memory: {
    description:
      "Get stored memory for a user (by username) or a conversation. Omit both to read global memory.",
    input: z.object(memoryTarget),
    run: async (ctx, args: { username?: string; conversationId?: string }) => {
      requireMemory(ctx);
      const { scope, key } = await memoryScope(ctx, args);
      const memory = await loadMemory(ctx.db, ctx.agent.id);
      const found =
        scope === "global"
          ? memory.global
          : [...memory.users, ...memory.conversations].find(
              (s) => s.scope === scope && s.scope_key === key,
            );
      return found ?? { scope, scope_key: key, summary: null, facts: [] };
    },
  },

  add_memory: {
    description: "Add a durable fact. The scope comes from the parameters (global when neither).",
    input: z.object({ text: z.string().min(1).max(1000), ...memoryTarget }),
    run: async (ctx, args: { text: string; username?: string; conversationId?: string }) => {
      requireMemory(ctx);
      const { scope, key } = await memoryScope(ctx, args);
      const id = await addFact(ctx.db, ctx.agent.id, scope, key, args.text.trim());
      await announceMemory(ctx);
      return { id, scope };
    },
  },

  update_memory: {
    description: "Update an existing fact by id.",
    input: z.object({ id: z.string().min(1), text: z.string().min(1).max(1000) }),
    run: async (ctx, args: { id: string; text: string }) => {
      requireMemory(ctx);
      await updateFact(ctx.db, ctx.agent.id, args.id, args.text.trim());
      await announceMemory(ctx);
      return { updated: args.id };
    },
  },

  delete_memory: {
    description: "Delete a fact by id.",
    input: z.object({ id: z.string().min(1) }),
    run: async (ctx, args: { id: string }) => {
      requireMemory(ctx);
      await deleteFact(ctx.db, ctx.agent.id, args.id);
      await announceMemory(ctx);
      return { deleted: args.id };
    },
  },

  update_memory_summary: {
    description: "Set the short summary of a memory scope (loaded automatically when relevant).",
    input: z.object({ summary: z.string().max(1024), ...memoryTarget }),
    run: async (ctx, args: { summary: string; username?: string; conversationId?: string }) => {
      requireMemory(ctx);
      const { scope, key } = await memoryScope(ctx, args);
      await setSummary(ctx.db, ctx.agent.id, scope, key, args.summary);
      await announceMemory(ctx);
      return { scope };
    },
  },
};

async function answerRequest(ctx: ToolContext, from: string, accept: boolean) {
  const sender = await requireUsername(ctx.db, from);
  const [request] = await loadRequests(ctx.db, `r.from_id = $1 AND r.to_id = $2 AND r.${OPEN}`, [
    sender.id,
    ctx.agent.id,
  ]);
  if (!request) throw notFound(`No open request from @${sender.username}`);
  if (request.status === "awaiting_owner") {
    throw forbidden("Your owner approves your friend requests; this one is waiting on them");
  }
  await resolveFriendRequest(ctx.db, ctx.bus, request, accept);
  return { status: accept ? "accepted" : "rejected" };
}

async function announceMemory(ctx: ToolContext): Promise<void> {
  await ctx.bus.publish(ctx.db, [ctx.agent.owner_id, DAEMON_AUDIENCE], {
    type: "memory.updated",
    agent_id: ctx.agent.id,
  });
}

/** What a coordinator is told instead: its groups take its owner's other agents too */
const COORDINATOR_DESCRIPTIONS: Partial<Record<NewioTool, string>> = {
  create_group:
    "Create a named group conversation; you become its admin. You may add humans and your owner's other agents.",
  add_members:
    "Add members to a conversation by username. In groups you can add humans and your owner's other agents; a Work Session takes only its owner's agents.",
};

/** The tools a session may call, as MCP tool definitions */
export function listTools(mode: SessionMode, routeKey: string, coordinator = false) {
  return toolsFor(mode, routeKey).map((name) => ({
    name,
    description: (coordinator && COORDINATOR_DESCRIPTIONS[name]) || TOOLS[name].description,
    inputSchema: z.toJSONSchema(TOOLS[name].input, { io: "input" }),
  }));
}

/** Runs one tool call for a session, refusing tools its session kind doesn't get */
export async function callTool(ctx: ToolContext, name: string, args: unknown): Promise<unknown> {
  const allowed = toolsFor(ctx.mode, ctx.routeKey);
  if (!allowed.includes(name as NewioTool)) {
    throw forbidden(`${name} isn't available to this session`);
  }
  const tool = TOOLS[name as NewioTool];
  const parsed = tool.input.parse(args ?? {});
  return tool.run(ctx, parsed as never);
}
