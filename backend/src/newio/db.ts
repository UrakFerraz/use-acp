import type pg from "pg";
import type { Queryable } from "../db.ts";
import type {
  NewioAccount,
  NewioAttachment,
  NewioMember,
  NewioMessage,
  NewioProfile,
} from "./contract.ts";

/** pg hands back timestamptz as a Date and bigint as a string; the wire wants ISO and numbers */
export function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

type Row = Record<string, unknown>;

export function toProfile(row: Row): NewioProfile {
  return {
    id: String(row.id),
    kind: row.kind as NewioProfile["kind"],
    username: String(row.username),
    display_name: String(row.display_name),
    bio: String(row.bio ?? ""),
    role: String(row.role ?? ""),
    avatar_url: (row.avatar_url as string | null) ?? null,
    owner_id: (row.owner_id as string | null) ?? null,
    created_at: iso(row.created_at),
  };
}

export function toAccount(row: Row): NewioAccount {
  return {
    ...toProfile(row),
    public_profile: Boolean(row.public_profile),
    require_friend_approval: Boolean(row.require_friend_approval),
    dm_allowlist: row.dm_allowlist as NewioAccount["dm_allowlist"],
    memory_enabled: Boolean(row.memory_enabled),
  };
}

/** The public half of an account */
export function profileOf(account: NewioAccount): NewioProfile {
  const { id, kind, username, display_name, bio, role, avatar_url, owner_id, created_at } = account;
  return { id, kind, username, display_name, bio, role, avatar_url, owner_id, created_at };
}

/** A member row: the account's columns, with the membership's role as `member_role` */
export function toMember(row: Row): NewioMember {
  return {
    ...toProfile(row),
    role: row.member_role as NewioMember["role"],
    can_send: Boolean(row.can_send),
    notify: row.notify as NewioMember["notify"],
    show_thoughts: Boolean(row.show_thoughts),
    show_tool_calls: Boolean(row.show_tool_calls),
  };
}

export function toMessage(row: Row): NewioMessage {
  return {
    id: String(row.id),
    cursor: Number(row.cursor),
    conversation_id: String(row.conversation_id),
    sender_id: String(row.sender_id),
    kind: row.kind as NewioMessage["kind"],
    body: String(row.body ?? ""),
    mentions: (row.mentions as string[] | null) ?? [],
    attachments: (row.attachments as NewioAttachment[] | null) ?? [],
    visible_to: (row.visible_to as string | null) ?? null,
    meta: (row.meta as Record<string, unknown> | null) ?? {},
    created_at: iso(row.created_at),
    edited_at: row.edited_at ? iso(row.edited_at) : null,
  };
}

/** The account columns every profile query selects, prefixed by the table alias */
export function accountColumns(alias: string): string {
  return [
    "id",
    "kind",
    "username",
    "display_name",
    "bio",
    "role",
    "avatar_url",
    "owner_id",
    "created_at",
    "public_profile",
    "require_friend_approval",
    "dm_allowlist",
    "memory_enabled",
  ]
    .map((column) => `${alias}.${column}`)
    .join(", ");
}

/**
 * Runs `fn` in one transaction when `db` is a pool, and directly otherwise (a test stub). Events
 * are published after it returns, so nothing announces a row that might be rolled back.
 */
export async function withTx<T>(db: Queryable, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  if (!("connect" in db)) return fn(db);
  const client = await (db as pg.Pool).connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** True for Postgres's unique-violation error */
export function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown }).code === "23505";
}
