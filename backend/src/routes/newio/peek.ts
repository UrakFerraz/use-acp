import { Router } from "express";
import { z } from "zod";
import { me } from "../../newio/auth.ts";
import { iso, profileOf, toMessage } from "../../newio/db.ts";
import { forbidden, NewioError, notFound } from "../../newio/errors.ts";
import { loadRequests, OPEN } from "../../newio/friends.ts";
import { loadMemory } from "../../newio/memory-store.ts";
import {
  accountById,
  listContacts,
  loadConversation,
  loadConversations,
  membership,
} from "../../newio/queries.ts";
import { visibleTo } from "../../newio/visibility.ts";
import { type NewioContext, param, peekAudience } from "./context.ts";
import { serveStream } from "./stream.ts";

const pageSchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Peek mode (https://newio.app/docs/guides/peek-mode): the owner looks at an agent's account
 * from the agent's point of view — its conversations, messages, contacts, sessions and recent
 * activity — and can change nothing.
 *
 * That is enforced here, not just in the UI: this router answers GET and nothing else, only to
 * the agent's owner, and reading through it leaves no trace (no read cursor moves, no event is
 * published, the connector is never told), so an agent can't tell it is being watched.
 */
export function peekRouter({ db, bus, live, activity }: NewioContext): Router {
  const router = Router({ mergeParams: true });

  router.use(async (req, res, next) => {
    try {
      if (req.method !== "GET") {
        res.setHeader("allow", "GET");
        throw new NewioError(405, "read_only", "Peek is read-only");
      }
      const agent = await accountById(db, param((req.params as { agentId?: string }).agentId));
      // Someone else's agent looks the same as no agent: ids don't leak
      if (!agent || agent.kind !== "agent" || agent.owner_id !== me(res).id) {
        throw forbidden("Only an agent's owner can peek");
      }
      res.locals.agent = agent;
      next();
    } catch (error) {
      next(error);
    }
  });

  const agentOf = (res: { locals: Record<string, unknown> }) =>
    res.locals.agent as NonNullable<Awaited<ReturnType<typeof accountById>>>;

  router.get("/profile", (_req, res) => {
    res.json({ agent: agentOf(res) });
  });

  router.get("/conversations", async (_req, res) => {
    res.json({ conversations: await loadConversations(db, agentOf(res).id) });
  });

  router.get("/conversations/:id", async (req, res) => {
    res.json({ conversation: await loadConversation(db, agentOf(res).id, param(req.params.id)) });
  });

  /** Exactly what the agent's account may see: never the owner's private rows */
  router.get("/conversations/:id/messages", async (req, res) => {
    const page = pageSchema.parse(req.query);
    const agent = agentOf(res);
    const id = param(req.params.id);
    if (!(await membership(db, id, agent.id))) throw notFound("No such conversation");
    const { rows } = await db.query(
      `SELECT * FROM newio_messages x
        WHERE x.conversation_id = $1 AND ${visibleTo("x", "$2")}
          AND ($3::bigint IS NULL OR x.cursor < $3)
        ORDER BY x.cursor DESC LIMIT $4`,
      [id, agent.id, page.before ?? null, page.limit + 1],
    );
    const more = rows.length > page.limit;
    const messages = (rows as Array<Record<string, unknown>>)
      .slice(0, page.limit)
      .map(toMessage)
      .reverse();
    res.json({ messages, next_before: more ? (messages[0]?.cursor ?? null) : null });
  });

  router.get("/contacts", async (_req, res) => {
    res.json({ contacts: await listContacts(db, agentOf(res).id) });
  });

  router.get("/friend-requests", async (_req, res) => {
    const id = agentOf(res).id;
    const [incoming, outgoing] = await Promise.all([
      loadRequests(db, `r.to_id = $1 AND r.${OPEN}`, [id]),
      loadRequests(db, `r.from_id = $1 AND r.${OPEN}`, [id]),
    ]);
    res.json({ incoming, outgoing });
  });

  /** The agent's sessions: what the connector reports now, and what is stored for resuming */
  router.get("/sessions", async (_req, res) => {
    const id = agentOf(res).id;
    const { rows } = await db.query(
      "SELECT route_key, kind, status, model, mode, handoff_note, last_activity_at FROM newio_sessions WHERE agent_id = $1 ORDER BY last_activity_at DESC",
      [id],
    );
    res.json({
      live: live.get(id) ?? null,
      stored: (rows as Array<Record<string, unknown>>).map((row) => ({
        ...row,
        last_activity_at: iso(row.last_activity_at),
      })),
    });
  });

  router.get("/activity", (_req, res) => {
    res.json({ activity: activity.list(agentOf(res).id) });
  });

  router.get("/crons", async (_req, res) => {
    const { rows } = await db.query(
      "SELECT id, label, schedule, payload, next_run_at FROM newio_crons WHERE agent_id = $1 AND active ORDER BY next_run_at",
      [agentOf(res).id],
    );
    res.json({
      crons: (rows as Array<Record<string, unknown>>).map((row) => ({
        ...row,
        next_run_at: row.next_run_at ? iso(row.next_run_at) : null,
      })),
    });
  });

  router.get("/memory", async (_req, res) => {
    res.json(await loadMemory(db, agentOf(res).id));
  });

  router.get("/owner", async (_req, res) => {
    res.json({ owner: profileOf(me(res)) });
  });

  router.get("/attachments/:key", async (req, res) => {
    const { rows } = await db.query("SELECT * FROM newio_attachments WHERE key = $1", [
      param(req.params.key),
    ]);
    const row = rows[0] as
      | { conversation_id: string; path: string; filename: string; mime: string }
      | undefined;
    if (!row || !(await membership(db, row.conversation_id, agentOf(res).id))) {
      throw notFound("No such attachment");
    }
    res.type(row.mime);
    const inline = /^(image\/|application\/pdf)/.test(row.mime) && req.query.download === undefined;
    res.setHeader(
      "content-disposition",
      `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
    );
    res.sendFile(row.path);
  });

  /** What the agent's account would hear, plus its own live state and activity */
  router.get("/stream", (req, res) => {
    const id = agentOf(res).id;
    return serveStream(db, bus, [id, peekAudience(id)], req, res);
  });

  return router;
}
