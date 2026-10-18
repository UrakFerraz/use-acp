import { randomUUID } from "node:crypto";
import type { Queryable } from "../db.ts";
import { DAEMON_AUDIENCE } from "./bus.ts";
import type {
  MessageKind,
  NewioAccount,
  NewioAttachment,
  NewioConversation,
  NewioMember,
  NewioMessage,
  NewioProfile,
} from "./contract.ts";
import { accountColumns, iso, toAccount, toMember, toMessage, toProfile } from "./db.ts";
import { notFound } from "./errors.ts";
import { visibleTo } from "./visibility.ts";

type Row = Record<string, unknown>;

export async function accountById(db: Queryable, id: string): Promise<NewioAccount | null> {
  const { rows } = await db.query(
    `SELECT ${accountColumns("a")} FROM newio_accounts a WHERE a.id = $1`,
    [id],
  );
  return rows[0] ? toAccount(rows[0] as Row) : null;
}

export async function accountByUsername(
  db: Queryable,
  username: string,
): Promise<NewioAccount | null> {
  const { rows } = await db.query(
    `SELECT ${accountColumns("a")} FROM newio_accounts a WHERE lower(a.username) = lower($1)`,
    [username.replace(/^@/, "")],
  );
  return rows[0] ? toAccount(rows[0] as Row) : null;
}

/** Like accountByUsername, but a missing account is a 404 naming it */
export async function requireUsername(db: Queryable, username: string): Promise<NewioAccount> {
  const account = await accountByUsername(db, username);
  if (!account) throw notFound(`No account @${username.replace(/^@/, "")}`);
  return account;
}

export async function areContacts(db: Queryable, a: string, b: string): Promise<boolean> {
  const { rows } = await db.query(
    "SELECT 1 FROM newio_contacts WHERE account_id = $1 AND contact_id = $2",
    [a, b],
  );
  return rows.length > 0;
}

export async function addContacts(db: Queryable, a: string, b: string): Promise<void> {
  await db.query(
    `INSERT INTO newio_contacts (account_id, contact_id) VALUES ($1, $2), ($2, $1)
     ON CONFLICT DO NOTHING`,
    [a, b],
  );
}

export async function contactCount(db: Queryable, id: string): Promise<number> {
  const { rows } = await db.query(
    "SELECT count(*)::int AS n FROM newio_contacts WHERE account_id = $1",
    [id],
  );
  return (rows[0] as { n: number }).n;
}

export async function listContacts(db: Queryable, id: string): Promise<NewioProfile[]> {
  const { rows } = await db.query(
    `SELECT ${accountColumns("a")} FROM newio_contacts c
       JOIN newio_accounts a ON a.id = c.contact_id
      WHERE c.account_id = $1
      ORDER BY lower(a.display_name)`,
    [id],
  );
  return (rows as Row[]).map(toProfile);
}

/** The owner of every agent among `ids`, so they hear about their agents' activity */
async function ownersOf(db: Queryable, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const { rows } = await db.query(
    "SELECT DISTINCT owner_id FROM newio_accounts WHERE id = ANY($1) AND owner_id IS NOT NULL",
    [ids],
  );
  return (rows as Array<{ owner_id: string }>).map((row) => row.owner_id);
}

/**
 * Who hears about an account-level change: the account itself, its owner when it is an agent,
 * and the daemon when it is an agent (the connector acts for it).
 */
export async function accountAudience(db: Queryable, ids: string[]): Promise<string[]> {
  const owners = await ownersOf(db, ids);
  const { rows } = await db.query(
    "SELECT 1 FROM newio_accounts WHERE id = ANY($1) AND kind = 'agent' LIMIT 1",
    [ids],
  );
  return [...ids, ...owners, ...(rows.length ? [DAEMON_AUDIENCE] : [])];
}

export interface ConversationAudience {
  members: string[];
  /** Members plus the daemon when an agent is in it */
  all: string[];
}

export async function conversationAudience(
  db: Queryable,
  conversationId: string,
): Promise<ConversationAudience> {
  const { rows } = await db.query(
    `SELECT m.account_id, a.kind FROM newio_members m
       JOIN newio_accounts a ON a.id = m.account_id
      WHERE m.conversation_id = $1`,
    [conversationId],
  );
  const typed = rows as Array<{ account_id: string; kind: string }>;
  const members = typed.map((row) => row.account_id);
  const hasAgent = typed.some((row) => row.kind === "agent");
  return { members, all: hasAgent ? [...members, DAEMON_AUDIENCE] : members };
}

export async function membership(
  db: Queryable,
  conversationId: string,
  accountId: string,
): Promise<Row | null> {
  const { rows } = await db.query(
    "SELECT * FROM newio_members WHERE conversation_id = $1 AND account_id = $2",
    [conversationId, accountId],
  );
  return (rows[0] as Row | undefined) ?? null;
}

/** Message kinds that count towards unread and the list's preview line */
const CONVERSATIONAL: MessageKind[] = ["text", "system", "permission_request"];

/**
 * The conversations `viewerId` belongs to (or just `ids`), as that viewer sees them: their own
 * membership settings, unread count and the last message they may see. Peek passes an agent as
 * the viewer and gets the agent's view.
 */
export async function loadConversations(
  db: Queryable,
  viewerId: string,
  ids?: string[],
): Promise<NewioConversation[]> {
  const { rows } = await db.query(
    `SELECT c.*, m.role, m.can_send, m.notify, m.show_thoughts, m.show_tool_calls, m.pinned,
            m.muted, m.last_read_cursor,
            (SELECT count(*)::int FROM newio_messages x
              WHERE x.conversation_id = c.id AND x.cursor > m.last_read_cursor
                AND x.sender_id <> $1 AND x.kind = ANY($3) AND ${visibleTo("x", "$1")}) AS unread,
            (SELECT row_to_json(x) FROM newio_messages x
              WHERE x.conversation_id = c.id AND x.kind = ANY($3) AND ${visibleTo("x", "$1")}
              ORDER BY x.cursor DESC LIMIT 1) AS last_message
       FROM newio_conversations c
       JOIN newio_members m ON m.conversation_id = c.id AND m.account_id = $1
      WHERE ($2::text[] IS NULL OR c.id = ANY($2))
      ORDER BY c.last_message_at DESC`,
    [viewerId, ids ?? null, CONVERSATIONAL],
  );
  const conversations = rows as Row[];
  if (conversations.length === 0) return [];

  const { rows: memberRows } = await db.query(
    `SELECT m.conversation_id, m.role AS member_role, m.can_send, m.notify, m.show_thoughts,
            m.show_tool_calls,
            ${accountColumns("a")}
       FROM newio_members m JOIN newio_accounts a ON a.id = m.account_id
      WHERE m.conversation_id = ANY($1)
      ORDER BY m.joined_at`,
    [conversations.map((row) => row.id)],
  );
  const membersBy = new Map<string, NewioMember[]>();
  for (const row of memberRows as Row[]) {
    const id = String(row.conversation_id);
    const list = membersBy.get(id) ?? [];
    list.push(toMember(row));
    membersBy.set(id, list);
  }

  return conversations.map((row) => ({
    id: String(row.id),
    kind: row.kind as NewioConversation["kind"],
    title: (row.title as string | null) ?? null,
    owner_id: String(row.owner_id),
    created_at: iso(row.created_at),
    last_message_at: iso(row.last_message_at),
    working_dir: (row.working_dir as string | null) ?? null,
    members: membersBy.get(String(row.id)) ?? [],
    me: {
      role: row.role as NewioConversation["me"]["role"],
      can_send: Boolean(row.can_send),
      notify: row.notify as NewioConversation["me"]["notify"],
      show_thoughts: Boolean(row.show_thoughts),
      show_tool_calls: Boolean(row.show_tool_calls),
      pinned: Boolean(row.pinned),
      muted: Boolean(row.muted),
      last_read_cursor: Number(row.last_read_cursor),
    },
    last_message: row.last_message ? toMessage(row.last_message as Row) : null,
    unread: Number(row.unread),
  }));
}

/** One conversation as `viewerId` sees it; a 404 when they are not in it */
export async function loadConversation(
  db: Queryable,
  viewerId: string,
  id: string,
): Promise<NewioConversation> {
  const [conversation] = await loadConversations(db, viewerId, [id]);
  if (!conversation) throw notFound("No such conversation");
  return conversation;
}

export interface NewMessage {
  id?: string;
  conversationId: string;
  senderId: string;
  kind?: MessageKind;
  body: string;
  mentions?: string[];
  attachments?: NewioAttachment[];
  visibleTo?: string | null;
  meta?: Record<string, unknown>;
}

/**
 * Inserts a message and moves the conversation's activity time. A message whose id already
 * exists (a retried send) is returned as stored rather than written twice.
 */
export async function insertMessage(db: Queryable, message: NewMessage): Promise<NewioMessage> {
  const id = message.id ?? randomUUID();
  const { rows } = await db.query(
    `INSERT INTO newio_messages
       (id, conversation_id, sender_id, kind, body, mentions, attachments, visible_to, meta)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (id) DO NOTHING
     RETURNING *`,
    [
      id,
      message.conversationId,
      message.senderId,
      message.kind ?? "text",
      message.body,
      message.mentions ?? [],
      JSON.stringify(message.attachments ?? []),
      message.visibleTo ?? null,
      JSON.stringify(message.meta ?? {}),
    ],
  );
  if (rows[0]) {
    const stored = toMessage(rows[0] as Row);
    if (stored.kind !== "thought" && stored.kind !== "tool_call") {
      await db.query("UPDATE newio_conversations SET last_message_at = now() WHERE id = $1", [
        message.conversationId,
      ]);
    }
    // Your own message is read the moment you send it
    await db.query(
      `UPDATE newio_members SET last_read_cursor = GREATEST(last_read_cursor, $3)
        WHERE conversation_id = $1 AND account_id = $2`,
      [message.conversationId, message.senderId, stored.cursor],
    );
    return stored;
  }
  const existing = await db.query("SELECT * FROM newio_messages WHERE id = $1", [id]);
  return toMessage(existing.rows[0] as Row);
}

/** Who a message is announced to: its one viewer when it is private, else the conversation */
export async function messageAudience(db: Queryable, message: NewioMessage): Promise<string[]> {
  const { all } = await conversationAudience(db, message.conversation_id);
  if (!message.visible_to) return all;
  // A private row still reaches the daemon, which is what acts on a permission answer
  return all.includes(DAEMON_AUDIENCE)
    ? [message.visible_to, DAEMON_AUDIENCE]
    : [message.visible_to];
}
