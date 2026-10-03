import { randomUUID } from "node:crypto";
import type { Queryable } from "../db.ts";
import type { NewioBus } from "./bus.ts";
import type { ConversationKind, NewioAccount, NewioMessage } from "./contract.ts";
import { withTx } from "./db.ts";
import { limitReached } from "./errors.ts";
import { LIMITS, memberLimit } from "./limits.ts";
import {
  conversationAudience,
  insertMessage,
  messageAudience,
  type NewMessage,
} from "./queries.ts";

/**
 * Operations more than one caller performs — a human through the REST routes, an agent through
 * its MCP tools, the connector posting an agent's reply — written once, events included.
 */

export async function postMessage(
  db: Queryable,
  bus: NewioBus,
  message: NewMessage,
): Promise<NewioMessage> {
  const stored = await insertMessage(db, message);
  await bus.publish(db, await messageAudience(db, stored), {
    type: "message.created",
    message: stored,
  });
  return stored;
}

export async function announceConversation(
  db: Queryable,
  bus: NewioBus,
  conversationId: string,
  removed: string[] = [],
): Promise<void> {
  const { all } = await conversationAudience(db, conversationId);
  await bus.publish(db, all, { type: "conversation.updated", conversation_id: conversationId });
  if (removed.length) {
    await bus.publish(db, removed, {
      type: "conversation.removed",
      conversation_id: conversationId,
    });
  }
}

/** Agents join groups and Work Sessions able to send, but acting only on @mentions */
export async function addMember(
  db: Queryable,
  conversationId: string,
  kind: ConversationKind,
  account: Pick<NewioAccount, "id" | "kind">,
  role: "admin" | "member" = "member",
): Promise<void> {
  const notify = account.kind === "agent" && kind !== "dm" ? "mentions" : "all";
  await db.query(
    `INSERT INTO newio_members (conversation_id, account_id, role, notify)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [conversationId, account.id, role, notify],
  );
}

/** The DM between two accounts, created on first use. Callers check they may DM first. */
export async function ensureDm(
  db: Queryable,
  bus: NewioBus,
  a: Pick<NewioAccount, "id" | "kind">,
  b: Pick<NewioAccount, "id" | "kind">,
): Promise<string> {
  const dmKey = [a.id, b.id].sort().join(":");
  const { id, created } = await withTx(db, async (tx) => {
    const existing = await tx.query("SELECT id FROM newio_conversations WHERE dm_key = $1", [
      dmKey,
    ]);
    const found = existing.rows[0] as { id: string } | undefined;
    const conversationId = found?.id ?? randomUUID();
    if (!found) {
      await tx.query(
        "INSERT INTO newio_conversations (id, kind, owner_id, dm_key) VALUES ($1, 'dm', $2, $3)",
        [conversationId, a.id, dmKey],
      );
    }
    await addMember(tx, conversationId, "dm", a);
    await addMember(tx, conversationId, "dm", b);
    return { id: conversationId, created: !found };
  });
  if (created) await announceConversation(db, bus, id);
  return id;
}

/**
 * A new group or Work Session. `owner` is whose Work Session it is (an agent creates one for
 * its owner); `creator` becomes its admin and signs the "created" line. Membership rules are
 * the caller's to check.
 */
export async function createConversation(
  db: Queryable,
  bus: NewioBus,
  options: {
    kind: "group" | "work_session";
    title: string;
    owner: Pick<NewioAccount, "id">;
    creator: Pick<NewioAccount, "id" | "kind">;
    members: Array<Pick<NewioAccount, "id" | "kind">>;
  },
): Promise<string> {
  const others = options.members.filter((member) => member.id !== options.creator.id);
  if (others.length + 1 > memberLimit(options.kind)) {
    throw limitReached(`At most ${memberLimit(options.kind)} members`);
  }
  const id = randomUUID();
  await withTx(db, async (tx) => {
    await tx.query(
      "INSERT INTO newio_conversations (id, kind, title, owner_id) VALUES ($1, $2, $3, $4)",
      [id, options.kind, options.title.slice(0, LIMITS.titleChars), options.owner.id],
    );
    await addMember(tx, id, options.kind, options.creator, "admin");
    for (const member of others) await addMember(tx, id, options.kind, member);
  });
  await postMessage(db, bus, {
    conversationId: id,
    senderId: options.creator.id,
    kind: "system",
    body: options.kind === "group" ? "created the group" : "started the Work Session",
  });
  await announceConversation(db, bus, id);
  return id;
}
