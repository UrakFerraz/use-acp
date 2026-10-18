import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import express, { type RequestHandler, Router } from "express";
import { z } from "zod";
import type { Queryable } from "../../db.ts";
import { ensureDm, postMessage } from "../../newio/actions.ts";
import { DAEMON_AUDIENCE, type NewioBus } from "../../newio/bus.ts";
import type { NewioLiveState } from "../../newio/contract.ts";
import { bearer, hashToken, mintToken, sameSecret } from "../../newio/daemon-token.ts";
import { accountColumns, iso, toAccount, toMessage } from "../../newio/db.ts";
import { badRequest, forbidden, NewioError, notFound } from "../../newio/errors.ts";
import { loadRequests } from "../../newio/friends.ts";
import { LIMITS } from "../../newio/limits.ts";
import type { LiveStore } from "../../newio/live.ts";
import { loadMemory } from "../../newio/memory-store.ts";
import { parseMentions } from "../../newio/mentions.ts";
import {
  accountById,
  conversationAudience,
  loadConversation,
  membership,
  messageAudience,
} from "../../newio/queries.ts";
import { loadAgents } from "./agents.ts";
import { safeFilename } from "./attachments.ts";
import { type NewioContext, param, peekAudience } from "./context.ts";
import { serveStream } from "./stream.ts";

/** Only the connector, holding the daemon token, gets past this */
export function requireDaemon(token: () => string): RequestHandler {
  return (req, _res, next) => {
    const presented = bearer(req.get("authorization"));
    if (!presented || !sameSecret(presented, token())) {
      next(new NewioError(401, "unauthenticated", "The daemon token is required"));
      return;
    }
    next();
  };
}

const optionSchema = z.object({ value: z.string().max(300), name: z.string().max(300) });

const stateSchema = z.object({
  status: z.enum(["stopped", "starting", "running", "error"]),
  detail: z.string().max(4000).nullable().optional(),
  agent_info: z.record(z.string(), z.unknown()).nullable().optional(),
  config_options: z
    .object({
      models: z.array(optionSchema).max(500),
      efforts: z.record(z.string().max(300), z.array(optionSchema).max(50)),
      modes: z.array(optionSchema).max(50).optional(),
    })
    .nullable()
    .optional(),
});

const messageSchema = z.object({
  id: z.string().min(1).max(100).optional(),
  conversation_id: z.string().min(1),
  kind: z.enum(["text", "system", "permission_request", "thought", "tool_call"]),
  body: z.string().max(LIMITS.messageChars * 5),
  visible_to: z.string().nullable().optional(),
  meta: z.record(z.string(), z.unknown()).default({}),
});

const activitySchema = z.object({
  id: z.string().min(1).max(100),
  at: z.iso.datetime(),
  route_key: z.string().min(1).max(200),
  type: z.enum([
    "session",
    "turn_start",
    "turn_end",
    "thought",
    "tool_call",
    "tool_update",
    "text",
    "permission",
  ]),
  text: z.string().max(50_000),
  meta: z.record(z.string(), z.unknown()).optional(),
});

const sessionSchema = z.object({
  acp_session_id: z.string().nullable().optional(),
  kind: z.string().min(1),
  status: z.enum(["open", "closed"]).default("open"),
  model: z.string().nullable().optional(),
  mode: z.string().nullable().optional(),
  handoff_note: z.string().max(20_000).nullable().optional(),
  // Left out means unchanged; null clears
  pick_model: z.string().max(200).nullable().optional(),
  pick_mode: z.string().max(200).nullable().optional(),
  // The folder the session was opened in; left out keeps the one stored
  cwd: z.string().max(4000).nullable().optional(),
});

/** The rows behind every agent the connector should know about, with owner and runtime */
async function daemonAgents(db: Queryable) {
  const { rows } = await db.query(
    `SELECT a.owner_id FROM newio_accounts a JOIN newio_agent_runtimes r ON r.agent_id = a.id
      WHERE a.kind = 'agent' GROUP BY a.owner_id`,
  );
  const agents = [];
  for (const row of rows as Array<{ owner_id: string }>) {
    agents.push(...(await loadAgents(db, row.owner_id)).filter((agent) => agent.runtime));
  }
  return agents;
}

/**
 * The connector's API (`Authorization: Bearer <daemon token>`): its event stream, the agents to
 * run, and acting for them — posting their replies, thoughts, tool calls and permission
 * requests, remembering their sessions, reporting their state. See demo/newio-connector.
 */
export function daemonRouter({ db, bus, live, activity, daemonToken }: NewioContext): Router {
  const router = Router();
  router.use(requireDaemon(daemonToken));

  /** A known agent, else a 404 */
  const agentOf = async (id: string) => {
    const agent = await accountById(db, id);
    if (!agent || agent.kind !== "agent") throw notFound("No such agent");
    return agent;
  };

  // With no connector attached nothing runs agents: say so, rather than leave them "Online"
  let connectors = 0;
  router.get("/stream", (req, res) => {
    connectors += 1;
    req.on("close", () => {
      connectors -= 1;
      if (connectors === 0) {
        void markOffline(db, bus, live).catch((error: Error) =>
          console.error("[newio] could not mark agents offline:", error.message),
        );
      }
    });
    return serveStream(db, bus, DAEMON_AUDIENCE, req, res);
  });

  router.get("/agents", async (_req, res) => {
    res.json({ agents: await daemonAgents(db) });
  });

  router.patch("/agents/:id/runtime", async (req, res) => {
    const body = stateSchema.parse(req.body);
    const agent = await agentOf(param(req.params.id));
    await db.query(
      `UPDATE newio_agent_runtimes SET status = $2, detail = $3,
         agent_info = CASE WHEN $4::boolean THEN $5::jsonb ELSE agent_info END,
         config_options = CASE WHEN $6::boolean THEN $7::jsonb ELSE config_options END,
         updated_at = now()
       WHERE agent_id = $1`,
      [
        agent.id,
        body.status,
        body.detail ?? null,
        body.agent_info !== undefined,
        body.agent_info ? JSON.stringify(body.agent_info) : null,
        body.config_options !== undefined,
        body.config_options ? JSON.stringify(body.config_options) : null,
      ],
    );
    if (body.status === "stopped" || body.status === "error") {
      for (const id of live.set(agent.id, null).stopped) {
        await announceWorking(agent.id, id, false);
      }
      bus.publishLive([agent.owner_id, peekAudience(agent.id)], {
        type: "runtime.live",
        agent_id: agent.id,
        live: null,
      });
    }
    await bus.publish(db, [agent.owner_id, agent.id], {
      type: "runtime.updated",
      agent_id: agent.id,
    });
    res.json({ ok: true });
  });

  const announceWorking = async (agentId: string, conversationId: string, working: boolean) => {
    const { members } = await conversationAudience(db, conversationId);
    bus.publishLive(members, {
      type: "agent.working",
      agent_id: agentId,
      conversation_id: conversationId,
      working,
    });
  };

  /** The agent's sessions as the connector sees them now: the control menu and Peek read this */
  router.put("/agents/:id/live", async (req, res) => {
    const agent = await agentOf(param(req.params.id));
    const state = { ...(req.body as NewioLiveState), agent_id: agent.id };
    const { started, stopped } = live.set(agent.id, state);
    for (const id of started) await announceWorking(agent.id, id, true);
    for (const id of stopped) await announceWorking(agent.id, id, false);
    bus.publishLive([agent.owner_id, peekAudience(agent.id)], {
      type: "runtime.live",
      agent_id: agent.id,
      live: state,
    });
    res.json({ ok: true });
  });

  /** What the agent just did, for its owner's Peek: kept in memory, never stored */
  router.post("/agents/:id/activity", async (req, res) => {
    const body = z.object({ items: z.array(activitySchema).max(200) }).parse(req.body);
    const agent = await agentOf(param(req.params.id));
    activity.push(agent.id, body.items);
    bus.publishLive([peekAudience(agent.id)], {
      type: "runtime.activity",
      agent_id: agent.id,
      items: body.items,
    });
    res.json({ ok: true });
  });

  router.put("/agents/:id/current", async (req, res) => {
    const body = z
      .object({ route_key: z.string().min(1), conversation_id: z.string().nullable() })
      .parse(req.body);
    live.setCurrent(param(req.params.id), body.route_key, body.conversation_id);
    res.json({ ok: true });
  });

  /** `newio-connector agent start|stop|restart`: the CLI's way to the owner's switch */
  router.post("/agents/:id/control", async (req, res) => {
    const body = z.object({ action: z.enum(["start", "stop", "restart"]) }).parse(req.body);
    const agent = await agentOf(param(req.params.id));
    await db.query(
      "UPDATE newio_agent_runtimes SET desired_state = $2, updated_at = now() WHERE agent_id = $1",
      [agent.id, body.action === "stop" ? "stopped" : "running"],
    );
    await bus.publish(db, [agent.owner_id, agent.id, DAEMON_AUDIENCE], {
      type: "runtime.updated",
      agent_id: agent.id,
    });
    if (body.action === "restart") {
      await bus.publish(db, [DAEMON_AUDIENCE], {
        type: "agent.control",
        agent_id: agent.id,
        command: { action: "restart" },
      });
    }
    res.json({ ok: true });
  });

  /** A fresh token for the agent's MCP server; the previous one stops working */
  router.post("/agents/:id/token", async (req, res) => {
    const agent = await agentOf(param(req.params.id));
    const { token, hash } = mintToken();
    await db.query("UPDATE newio_accounts SET token_hash = $2 WHERE id = $1", [agent.id, hash]);
    res.json({ token });
  });

  /** What a fresh session's preamble needs: who the agent is, its owner, and its memory */
  router.get("/agents/:id/context", async (req, res) => {
    const agent = await agentOf(param(req.params.id));
    const owner = agent.owner_id ? await accountById(db, agent.owner_id) : null;
    res.json({
      agent,
      owner,
      memory: agent.memory_enabled ? await loadMemory(db, agent.id) : null,
    });
  });

  router.get("/agents/:id/sessions", async (req, res) => {
    const { rows } = await db.query("SELECT * FROM newio_sessions WHERE agent_id = $1", [
      param(req.params.id),
    ]);
    res.json({
      sessions: (rows as Array<Record<string, unknown>>).map((row) => ({
        ...row,
        last_activity_at: iso(row.last_activity_at),
      })),
    });
  });

  router.put("/agents/:id/sessions/:routeKey", async (req, res) => {
    const body = sessionSchema.parse(req.body);
    await db.query(
      `INSERT INTO newio_sessions
         (agent_id, route_key, acp_session_id, kind, status, model, mode, handoff_note, pick_model,
          pick_mode, cwd)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $11, $13)
       ON CONFLICT (agent_id, route_key) DO UPDATE SET
         acp_session_id = EXCLUDED.acp_session_id, kind = EXCLUDED.kind, status = EXCLUDED.status,
         model = COALESCE(EXCLUDED.model, newio_sessions.model),
         mode = COALESCE(EXCLUDED.mode, newio_sessions.mode),
         pick_model = CASE WHEN $10::boolean THEN EXCLUDED.pick_model ELSE newio_sessions.pick_model END,
         pick_mode = CASE WHEN $12::boolean THEN EXCLUDED.pick_mode ELSE newio_sessions.pick_mode END,
         cwd = COALESCE(EXCLUDED.cwd, newio_sessions.cwd),
         handoff_note = EXCLUDED.handoff_note, last_activity_at = now()`,
      [
        param(req.params.id),
        param(req.params.routeKey),
        body.acp_session_id ?? null,
        body.kind,
        body.status,
        body.model ?? null,
        body.mode ?? null,
        body.handoff_note ?? null,
        body.pick_model ?? null,
        body.pick_model !== undefined,
        body.pick_mode ?? null,
        body.pick_mode !== undefined,
        body.cwd ?? null,
      ],
    );
    res.json({ ok: true });
  });

  router.get("/agents/:id/conversations/:conversationId", async (req, res) => {
    res.json({
      conversation: await loadConversation(
        db,
        param(req.params.id),
        param(req.params.conversationId),
      ),
    });
  });

  /** The DM between the agent and its owner, for the startup greeting and permission requests */
  router.post("/agents/:id/owner-dm", async (req, res) => {
    const agent = await agentOf(param(req.params.id));
    const owner = agent.owner_id ? await accountById(db, agent.owner_id) : null;
    if (!owner) throw badRequest("no_owner", "The agent has no owner");
    res.json({ conversation_id: await ensureDm(db, bus, agent, owner) });
  });

  router.get("/agents/:id/friend-requests", async (req, res) => {
    const incoming = await loadRequests(
      db,
      "r.to_id = $1 AND r.status = 'pending' AND r.expires_at > now()",
      [param(req.params.id)],
    );
    res.json({ incoming });
  });

  /** Posts as the agent: a reply, or an owner-only thought, tool call or permission request */
  router.post("/agents/:id/messages", async (req, res) => {
    const body = messageSchema.parse(req.body);
    const agent = await agentOf(param(req.params.id));
    const member = await membership(db, body.conversation_id, agent.id);
    if (!member) throw forbidden("The agent isn't in that conversation");
    if (body.kind === "text" && !member.can_send) {
      throw forbidden("The agent is listen-only in that conversation");
    }
    const message = await postMessage(db, bus, {
      id: body.id,
      conversationId: body.conversation_id,
      senderId: agent.id,
      kind: body.kind,
      body: body.body,
      mentions: body.kind === "text" ? parseMentions(body.body) : [],
      visibleTo: body.visible_to ?? null,
      meta: body.meta,
    });
    res.status(201).json({ message });
  });

  /** Updates an agent's message in place: a tool call's status, a permission request's outcome */
  router.patch("/messages/:id", async (req, res) => {
    const body = z
      .object({ body: z.string().optional(), meta: z.record(z.string(), z.unknown()).optional() })
      .parse(req.body);
    const { rows } = await db.query(
      `UPDATE newio_messages SET
         body = COALESCE($2, body),
         meta = meta || COALESCE($3::jsonb, '{}'::jsonb),
         edited_at = CASE WHEN $2::text IS NULL THEN edited_at ELSE now() END
       WHERE id = $1 RETURNING *`,
      [param(req.params.id), body.body ?? null, body.meta ? JSON.stringify(body.meta) : null],
    );
    const row = rows[0] as Record<string, unknown> | undefined;
    if (!row) throw notFound("No such message");
    const message = toMessage(row);
    await bus.publish(db, await messageAudience(db, message), { type: "message.updated", message });
    res.json({ message });
  });

  router.get("/crons", async (_req, res) => {
    const { rows } = await db.query("SELECT * FROM newio_crons WHERE active ORDER BY next_run_at");
    res.json({
      crons: (rows as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        agent_id: String(row.agent_id),
        label: String(row.label),
        schedule: String(row.schedule),
        payload: (row.payload as string | null) ?? null,
        next_run_at: row.next_run_at ? iso(row.next_run_at) : null,
      })),
    });
  });

  router.patch("/crons/:id", async (req, res) => {
    const body = z
      .object({ next_run_at: z.iso.datetime().nullable(), active: z.boolean().optional() })
      .parse(req.body);
    await db.query(
      "UPDATE newio_crons SET next_run_at = $2, active = COALESCE($3, active) WHERE id = $1",
      [param(req.params.id), body.next_run_at, body.active ?? null],
    );
    res.json({ ok: true });
  });

  router.get("/accounts/:id", async (req, res) => {
    const { rows } = await db.query(
      `SELECT ${accountColumns("a")} FROM newio_accounts a WHERE a.id = $1`,
      [param(req.params.id)],
    );
    if (!rows[0]) throw notFound("No such account");
    res.json({ account: toAccount(rows[0] as Record<string, unknown>) });
  });

  return router;
}

/**
 * Marks every agent the connector was running as stopped: at backend startup (whatever ran
 * before is unknown now) and when the last connector disconnects. A connector that comes back
 * reports its agents again.
 */
export async function markOffline(db: Queryable, bus?: NewioBus, live?: LiveStore): Promise<void> {
  const { rows } = await db.query(
    `UPDATE newio_agent_runtimes r SET status = 'stopped', detail = NULL, updated_at = now()
       FROM newio_accounts a
      WHERE a.id = r.agent_id AND r.status IN ('running', 'starting')
      RETURNING r.agent_id, a.owner_id`,
  );
  for (const row of rows as Array<{ agent_id: string; owner_id: string | null }>) {
    live?.set(row.agent_id, null);
    bus?.publishLive([row.owner_id], { type: "runtime.live", agent_id: row.agent_id, live: null });
    await bus?.publish(db, [row.owner_id, row.agent_id], {
      type: "runtime.updated",
      agent_id: row.agent_id,
    });
  }
}

/** What `requireAgent` resolves: the agent and the session it called from */
interface AgentCaller {
  agentId: string;
  routeKey: string;
}

/**
 * An agent's MCP server (`Authorization: Bearer <agent token>`, `x-newio-session: <route key>`):
 * the session key comes from the connector, which launched the server for that session.
 */
export function requireAgent(db: Queryable): RequestHandler {
  return async (req, res, next) => {
    try {
      const token = bearer(req.get("authorization"));
      const routeKey = req.get("x-newio-session");
      if (!token || !routeKey) throw new NewioError(401, "unauthenticated", "Agent token required");
      const { rows } = await db.query(
        "SELECT id FROM newio_accounts WHERE kind = 'agent' AND token_hash = $1",
        [hashToken(token)],
      );
      const row = rows[0] as { id: string } | undefined;
      if (!row) throw new NewioError(401, "unauthenticated", "Unknown or replaced agent token");
      res.locals.caller = { agentId: row.id, routeKey } satisfies AgentCaller;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function caller(res: express.Response): AgentCaller {
  return res.locals.caller as AgentCaller;
}

/** An agent's upload, not yet in any conversation: the message that carries it claims it */
export async function storeAgentUpload(
  db: Queryable,
  mediaDir: string,
  agentId: string,
  filename: string,
  mime: string,
  data: Buffer,
) {
  const key = randomUUID();
  await mkdir(mediaDir, { recursive: true });
  const file = path.join(mediaDir, key);
  await writeFile(file, data);
  const name = safeFilename(filename);
  await db.query(
    `INSERT INTO newio_attachments (key, conversation_id, uploader_id, filename, mime, size, path)
     VALUES ($1, '', $2, $3, $4, $5, $6)`,
    [key, agentId, name, mime, data.length, file],
  );
  return { key, filename: name, mime, size: data.length };
}
