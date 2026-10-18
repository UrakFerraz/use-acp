import { randomUUID } from "node:crypto";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import type { Queryable } from "../../db.ts";
import { me } from "../../newio/auth.ts";
import type { ConversationKind, NewioAccount } from "../../newio/contract.ts";
import { withTx } from "../../newio/db.ts";
import { badRequest, forbidden, limitReached, notFound } from "../../newio/errors.ts";
import { LIMITS, memberLimit } from "../../newio/limits.ts";
import {
  accountById,
  areContacts,
  conversationAudience,
  insertMessage,
  loadConversation,
  loadConversations,
  membership,
  messageAudience,
  requireUsername,
} from "../../newio/queries.ts";
import {
  canAddToGroup,
  canDm,
  canJoinWorkSession,
  canSetWorkingDir,
  isOwnedBy,
} from "../../newio/rules.ts";
import { type NewioContext, param } from "./context.ts";

const title = z.string().trim().min(1).max(LIMITS.titleChars);

const workingDirSchema = z.object({
  working_dir: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .refine((dir) => path.isAbsolute(dir), "Must be an absolute path")
    .nullable(),
});

const createSchema = z.object({
  kind: z.enum(["dm", "group", "work_session"]),
  title: title.optional(),
  usernames: z.array(z.string().trim().min(1)).max(LIMITS.groupMembers),
});

const membersSchema = z.object({ usernames: z.array(z.string().trim().min(1)).min(1).max(50) });

const membershipSchema = z.object({
  pinned: z.boolean().optional(),
  muted: z.boolean().optional(),
});

const memberSettingsSchema = z.object({
  can_send: z.boolean().optional(),
  notify: z.enum(["all", "mentions", "none"]).optional(),
  show_thoughts: z.boolean().optional(),
  show_tool_calls: z.boolean().optional(),
});

/** Throws unless `account` may be put into a conversation of this kind by `adder` */
async function checkJoin(
  db: Queryable,
  kind: ConversationKind,
  owner: NewioAccount,
  adder: NewioAccount,
  account: NewioAccount,
): Promise<void> {
  if (kind === "work_session") {
    if (!canJoinWorkSession(owner, account)) {
      throw forbidden(`Only you and your agents can join a Work Session (@${account.username})`);
    }
    return;
  }
  if (!canAddToGroup(adder, account, await areContacts(db, adder.id, account.id))) {
    throw forbidden(`@${account.username} isn't in your contacts`);
  }
}

/** Agents join groups and Work Sessions able to send, but acting only on @mentions */
async function addMember(
  db: Queryable,
  conversationId: string,
  kind: ConversationKind,
  account: NewioAccount,
  role: "admin" | "member" = "member",
): Promise<void> {
  const notify = account.kind === "agent" && kind !== "dm" ? "mentions" : "all";
  await db.query(
    `INSERT INTO newio_members (conversation_id, account_id, role, notify)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [conversationId, account.id, role, notify],
  );
}

export function conversationsRouter({ db, bus }: NewioContext): Router {
  const router = Router();

  /** Announces a changed conversation to everyone in it, plus anyone who just left */
  const announce = async (id: string, removed: string[] = []) => {
    const { all } = await conversationAudience(db, id);
    await bus.publish(db, all, { type: "conversation.updated", conversation_id: id });
    if (removed.length) {
      await bus.publish(db, removed, { type: "conversation.removed", conversation_id: id });
    }
  };

  /** Posts a system line ("added @leo") and announces it */
  const systemLine = async (conversationId: string, actor: NewioAccount, body: string) => {
    const message = await insertMessage(db, {
      conversationId,
      senderId: actor.id,
      kind: "system",
      body,
    });
    await bus.publish(db, await messageAudience(db, message), { type: "message.created", message });
  };

  /** The conversation row, which the caller must be a member of */
  const requireMember = async (id: string, accountId: string) => {
    const { rows } = await db.query("SELECT * FROM newio_conversations WHERE id = $1", [id]);
    const conversation = rows[0] as
      | { id: string; kind: ConversationKind; owner_id: string; title: string | null }
      | undefined;
    const member = conversation ? await membership(db, id, accountId) : null;
    if (!conversation || !member) throw notFound("No such conversation");
    return { conversation, member };
  };

  router.get("/conversations", async (_req, res) => {
    res.json({ conversations: await loadConversations(db, me(res).id) });
  });

  router.get("/conversations/:id", async (req, res) => {
    res.json({ conversation: await loadConversation(db, me(res).id, param(req.params.id)) });
  });

  router.post("/conversations", async (req, res) => {
    const body = createSchema.parse(req.body);
    const caller = me(res);
    const others: NewioAccount[] = [];
    for (const username of new Set(body.usernames.map((name) => name.toLowerCase()))) {
      const account = await requireUsername(db, username);
      if (account.id !== caller.id) others.push(account);
    }

    if (body.kind === "dm") {
      const [other] = others;
      if (!other || others.length !== 1)
        throw badRequest("dm_needs_one", "A DM has one other person");
      if (!canDm(caller, other, await areContacts(db, caller.id, other.id))) {
        throw forbidden(`You can't DM @${other.username}`);
      }
      const dmKey = [caller.id, other.id].sort().join(":");
      const id = await withTx(db, async (tx) => {
        const existing = await tx.query("SELECT id FROM newio_conversations WHERE dm_key = $1", [
          dmKey,
        ]);
        const found = existing.rows[0] as { id: string } | undefined;
        const conversationId = found?.id ?? randomUUID();
        if (!found) {
          await tx.query(
            `INSERT INTO newio_conversations (id, kind, owner_id, dm_key) VALUES ($1, 'dm', $2, $3)`,
            [conversationId, caller.id, dmKey],
          );
        }
        await addMember(tx, conversationId, "dm", caller);
        await addMember(tx, conversationId, "dm", other);
        return conversationId;
      });
      await announce(id);
      res.status(201).json({ conversation: await loadConversation(db, caller.id, id) });
      return;
    }

    if (others.length + 1 > memberLimit(body.kind)) {
      throw limitReached(`At most ${memberLimit(body.kind)} members`);
    }
    if (body.kind === "work_session" && caller.kind !== "human") {
      throw forbidden("Only a human starts a Work Session from here");
    }
    for (const account of others) await checkJoin(db, body.kind, caller, caller, account);

    const fallback = [caller, ...others].map((account) => account.display_name).join(", ");
    const id = randomUUID();
    await withTx(db, async (tx) => {
      await tx.query(
        `INSERT INTO newio_conversations (id, kind, title, owner_id) VALUES ($1, $2, $3, $4)`,
        [id, body.kind, body.title ?? fallback.slice(0, LIMITS.titleChars), caller.id],
      );
      await addMember(tx, id, body.kind, caller, "admin");
      for (const account of others) await addMember(tx, id, body.kind, account);
    });
    await systemLine(
      id,
      caller,
      body.kind === "group" ? "created the group" : "started the Work Session",
    );
    await announce(id);
    res.status(201).json({ conversation: await loadConversation(db, caller.id, id) });
  });

  router.patch("/conversations/:id", async (req, res) => {
    const body = z.object({ title }).parse(req.body);
    const caller = me(res);
    const { conversation, member } = await requireMember(param(req.params.id), caller.id);
    if (conversation.kind === "dm") throw badRequest("dm_title", "A DM has no title");
    if (member.role !== "admin" && conversation.owner_id !== caller.id) {
      throw forbidden("Only an admin can rename");
    }
    await db.query("UPDATE newio_conversations SET title = $2 WHERE id = $1", [
      conversation.id,
      body.title,
    ]);
    await systemLine(conversation.id, caller, `renamed it to “${body.title}”`);
    await announce(conversation.id);
    res.json({ conversation: await loadConversation(db, caller.id, conversation.id) });
  });

  /** Where the conversation's agents work; null puts each back in its own folder */
  router.put("/conversations/:id/working-dir", async (req, res) => {
    const body = workingDirSchema.parse(req.body);
    const caller = me(res);
    const { conversation, member } = await requireMember(param(req.params.id), caller.id);
    if (conversation.kind === "dm") {
      throw badRequest("dm_working_dir", "A DM has no working directory");
    }
    const owner = await accountById(db, conversation.owner_id);
    if (!canSetWorkingDir(caller, member.role as "admin" | "member", owner)) {
      throw forbidden("Only an admin, or whoever made it, can set its working directory");
    }
    await db.query("UPDATE newio_conversations SET working_dir = $2 WHERE id = $1", [
      conversation.id,
      body.working_dir,
    ]);
    await systemLine(
      conversation.id,
      caller,
      body.working_dir
        ? `set the working directory to \`${body.working_dir}\``
        : "cleared the working directory",
    );
    await announce(conversation.id);
    res.json({ conversation: await loadConversation(db, caller.id, conversation.id) });
  });

  router.post("/conversations/:id/members", async (req, res) => {
    const body = membersSchema.parse(req.body);
    const caller = me(res);
    const { conversation } = await requireMember(param(req.params.id), caller.id);
    if (conversation.kind === "dm") throw badRequest("dm_members", "A DM can't take more people");
    const owner = (await accountById(db, conversation.owner_id)) ?? caller;
    const { members } = await conversationAudience(db, conversation.id);

    const adding: NewioAccount[] = [];
    for (const username of body.usernames) {
      const account = await requireUsername(db, username);
      if (members.includes(account.id) || adding.some((a) => a.id === account.id)) continue;
      await checkJoin(db, conversation.kind, owner, caller, account);
      adding.push(account);
    }
    if (members.length + adding.length > memberLimit(conversation.kind)) {
      throw limitReached(`At most ${memberLimit(conversation.kind)} members`);
    }
    for (const account of adding) await addMember(db, conversation.id, conversation.kind, account);
    if (adding.length) {
      await systemLine(
        conversation.id,
        caller,
        `added ${adding.map((account) => `@${account.username}`).join(", ")}`,
      );
    }
    await announce(conversation.id);
    res.json({ conversation: await loadConversation(db, caller.id, conversation.id) });
  });

  router.delete("/conversations/:id/members/:username", async (req, res) => {
    const caller = me(res);
    const { conversation, member } = await requireMember(param(req.params.id), caller.id);
    if (conversation.kind === "dm") throw badRequest("dm_members", "You can't leave a DM");
    const target = await requireUsername(db, param(req.params.username));
    const self = target.id === caller.id;
    // You may leave, remove your own agents, or remove anyone as an admin
    if (!self && !isOwnedBy(target, caller) && member.role !== "admin") {
      throw forbidden("Only an admin can remove members");
    }
    const { rowCount } = await db.query(
      "DELETE FROM newio_members WHERE conversation_id = $1 AND account_id = $2",
      [conversation.id, target.id],
    );
    if (!rowCount) throw notFound(`@${target.username} isn't in this conversation`);
    await systemLine(conversation.id, caller, self ? "left" : `removed @${target.username}`);
    await announce(conversation.id, [target.id]);
    res.json({ ok: true });
  });

  router.patch("/conversations/:id/membership", async (req, res) => {
    const body = membershipSchema.parse(req.body);
    const caller = me(res);
    const { conversation } = await requireMember(param(req.params.id), caller.id);
    await db.query(
      `UPDATE newio_members SET pinned = COALESCE($3, pinned), muted = COALESCE($4, muted)
        WHERE conversation_id = $1 AND account_id = $2`,
      [conversation.id, caller.id, body.pinned ?? null, body.muted ?? null],
    );
    await bus.publish(db, [caller.id], {
      type: "conversation.updated",
      conversation_id: conversation.id,
    });
    res.json({ conversation: await loadConversation(db, caller.id, conversation.id) });
  });

  /** How one of your agents behaves in a conversation: send rights, notifications, visibility */
  router.patch("/conversations/:id/members/:username", async (req, res) => {
    const body = memberSettingsSchema.parse(req.body);
    const caller = me(res);
    const target = await requireUsername(db, param(req.params.username));
    if (target.kind !== "agent" || target.owner_id !== caller.id) {
      throw forbidden("You can only change your own agents' settings");
    }
    const id = param(req.params.id);
    if (!(await membership(db, id, target.id))) throw notFound("Your agent isn't in it");
    await db.query(
      `UPDATE newio_members SET
         can_send        = COALESCE($3, can_send),
         notify          = COALESCE($4, notify),
         show_thoughts   = COALESCE($5, show_thoughts),
         show_tool_calls = COALESCE($6, show_tool_calls)
       WHERE conversation_id = $1 AND account_id = $2`,
      [
        id,
        target.id,
        body.can_send ?? null,
        body.notify ?? null,
        body.show_thoughts ?? null,
        body.show_tool_calls ?? null,
      ],
    );
    await announce(id);
    res.json({ ok: true });
  });

  router.post("/conversations/:id/convert", async (req, res) => {
    const caller = me(res);
    const { conversation } = await requireMember(param(req.params.id), caller.id);
    if (conversation.kind !== "work_session") {
      throw badRequest("not_work_session", "Only a Work Session converts to a group");
    }
    if (conversation.owner_id !== caller.id) throw forbidden("Only its owner can convert it");
    await db.query("UPDATE newio_conversations SET kind = 'group' WHERE id = $1", [
      conversation.id,
    ]);
    await systemLine(conversation.id, caller, "converted this Work Session to a group");
    await announce(conversation.id);
    res.json({ conversation: await loadConversation(db, caller.id, conversation.id) });
  });

  router.post("/conversations/:id/read", async (req, res) => {
    const body = z.object({ cursor: z.number().int().nonnegative() }).parse(req.body);
    const caller = me(res);
    const { conversation } = await requireMember(param(req.params.id), caller.id);
    const { rows } = await db.query(
      `UPDATE newio_members SET last_read_cursor = GREATEST(last_read_cursor, $3)
        WHERE conversation_id = $1 AND account_id = $2 RETURNING last_read_cursor`,
      [conversation.id, caller.id, body.cursor],
    );
    res.json({
      last_read_cursor: Number((rows[0] as { last_read_cursor: string }).last_read_cursor),
    });
  });

  return router;
}
