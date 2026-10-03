import { Router } from "express";
import { z } from "zod";
import { me } from "../../newio/auth.ts";
import type { NewioAttachment } from "../../newio/contract.ts";
import { toMessage } from "../../newio/db.ts";
import { badRequest, forbidden, notFound } from "../../newio/errors.ts";
import { LIMITS } from "../../newio/limits.ts";
import { parseMentions } from "../../newio/mentions.ts";
import { insertMessage, membership, messageAudience } from "../../newio/queries.ts";
import { visibleTo } from "../../newio/visibility.ts";
import { type NewioContext, param } from "./context.ts";

const sendSchema = z.object({
  // Minted by the client, so a retried send is stored once and the UI can match its echo
  id: z.string().min(1).max(100).optional(),
  body: z.string().max(LIMITS.messageChars).default(""),
  attachments: z.array(z.string().min(1)).max(LIMITS.attachmentsPerMessage).default([]),
});

const pageSchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export function messagesRouter({ db, bus, live }: NewioContext): Router {
  const router = Router();

  router.get("/conversations/:id/messages", async (req, res) => {
    const page = pageSchema.parse(req.query);
    const viewer = me(res);
    const id = param(req.params.id);
    if (!(await membership(db, id, viewer.id))) throw notFound("No such conversation");
    const { rows } = await db.query(
      `SELECT * FROM newio_messages x
        WHERE x.conversation_id = $1 AND ${visibleTo("x", "$2")}
          AND ($3::bigint IS NULL OR x.cursor < $3)
        ORDER BY x.cursor DESC LIMIT $4`,
      [id, viewer.id, page.before ?? null, page.limit + 1],
    );
    const more = rows.length > page.limit;
    const messages = (rows as Array<Record<string, unknown>>)
      .slice(0, page.limit)
      .map(toMessage)
      .reverse();
    res.json({ messages, next_before: more ? (messages[0]?.cursor ?? null) : null });
  });

  router.post("/conversations/:id/messages", async (req, res) => {
    const body = sendSchema.parse(req.body);
    const sender = me(res);
    const id = param(req.params.id);
    const member = await membership(db, id, sender.id);
    if (!member) throw notFound("No such conversation");
    if (!member.can_send) throw forbidden("You can't send messages in this conversation");
    const text = body.body.trim();
    if (!text && body.attachments.length === 0) throw badRequest("empty", "Say something");

    let attachments: NewioAttachment[] = [];
    if (body.attachments.length) {
      const { rows } = await db.query(
        `SELECT key, filename, mime, size FROM newio_attachments
          WHERE key = ANY($1) AND conversation_id = $2 AND uploader_id = $3`,
        [body.attachments, id, sender.id],
      );
      if (rows.length !== body.attachments.length) {
        throw badRequest("unknown_attachment", "Upload attachments to this conversation first");
      }
      attachments = (rows as Array<Record<string, unknown>>).map((row) => ({
        key: String(row.key),
        filename: String(row.filename),
        mime: String(row.mime),
        size: Number(row.size),
      }));
    }

    const message = await insertMessage(db, {
      id: body.id,
      conversationId: id,
      senderId: sender.id,
      body: text,
      mentions: parseMentions(text),
      attachments,
    });
    await bus.publish(db, await messageAudience(db, message), { type: "message.created", message });
    res.status(201).json({ message });
  });

  /**
   * Answers an agent's permission request. Only the owner it was sent to may, once, before it
   * expires; the connector hears the answer through message.updated and resolves the request.
   */
  router.post("/messages/:id/answer", async (req, res) => {
    const body = z.object({ option_id: z.string().min(1) }).parse(req.body);
    const viewer = me(res);
    const { rows } = await db.query("SELECT * FROM newio_messages WHERE id = $1", [
      param(req.params.id),
    ]);
    const row = rows[0] as Record<string, unknown> | undefined;
    const message = row ? toMessage(row) : null;
    if (!message || message.kind !== "permission_request" || message.visible_to !== viewer.id) {
      throw notFound("No such permission request");
    }
    const meta = message.meta as {
      status?: string;
      expires_at?: string;
      options?: Array<{ optionId: string; name: string }>;
    };
    if (meta.status !== "pending") throw badRequest("answered", "This request is already settled");
    if (meta.expires_at && Date.parse(meta.expires_at) < Date.now()) {
      throw badRequest("expired", "This request has expired");
    }
    const option = meta.options?.find((o) => o.optionId === body.option_id);
    if (!option) throw badRequest("unknown_option", "That isn't one of the request's options");
    const { rows: updated } = await db.query(
      `UPDATE newio_messages SET meta = meta || $2::jsonb WHERE id = $1 RETURNING *`,
      [
        message.id,
        JSON.stringify({
          status: "answered",
          answer: body.option_id,
          answer_name: option.name,
          answered_at: new Date().toISOString(),
        }),
      ],
    );
    const answered = toMessage(updated[0] as Record<string, unknown>);
    await bus.publish(db, await messageAudience(db, answered), {
      type: "message.updated",
      message: answered,
    });
    res.json({ message: answered });
  });

  /** Which agents are working in the viewer's conversations right now */
  router.get("/working", async (_req, res) => {
    const viewer = me(res);
    const pairs = live.working();
    if (pairs.length === 0) {
      res.json({ working: [] });
      return;
    }
    const { rows } = await db.query(
      "SELECT conversation_id FROM newio_members WHERE account_id = $1 AND conversation_id = ANY($2)",
      [viewer.id, pairs.map((pair) => pair.conversation_id)],
    );
    const mine = new Set(
      (rows as Array<{ conversation_id: string }>).map((r) => r.conversation_id),
    );
    res.json({ working: pairs.filter((pair) => mine.has(pair.conversation_id)) });
  });

  return router;
}
