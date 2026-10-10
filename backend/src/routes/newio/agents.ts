import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import type { Queryable } from "../../db.ts";
import { me } from "../../newio/auth.ts";
import { DAEMON_AUDIENCE, type NewioBus } from "../../newio/bus.ts";
import {
  AGENT_TYPES,
  type AgentControl,
  type NewioAccount,
  type NewioAgent,
  type NewioRuntime,
  SUBAGENT_POLICIES,
} from "../../newio/contract.ts";
import { accountColumns, iso, isUniqueViolation, toAccount, withTx } from "../../newio/db.ts";
import { captureEnv } from "../../newio/env.ts";
import { badRequest, conflict, limitReached, notFound } from "../../newio/errors.ts";
import { LIMITS } from "../../newio/limits.ts";
import {
  addFact,
  deleteFact,
  loadMemory,
  setSummary,
  updateFact,
} from "../../newio/memory-store.ts";
import { addContacts, conversationAudience, loadConversations } from "../../newio/queries.ts";
import { checkUsername } from "./accounts.ts";
import { avatarFile } from "./avatars.ts";
import { type NewioContext, param, peekAudience } from "./context.ts";

const registerSchema = z.object({
  username: z.string().trim(),
  display_name: z.string().trim().min(1).max(60),
  role: z.string().trim().max(LIMITS.roleChars).default(""),
});

const patchSchema = z.object({
  display_name: z.string().trim().min(1).max(60).optional(),
  bio: z.string().max(LIMITS.bioChars).optional(),
  role: z.string().trim().max(LIMITS.roleChars).optional(),
  avatar_url: z.string().max(2000).nullable().optional(),
  public_profile: z.boolean().optional(),
  require_friend_approval: z.boolean().optional(),
  dm_allowlist: z.enum(["owner", "owner_and_agents", "contacts"]).optional(),
  memory_enabled: z.boolean().optional(),
});

const runtimeSchema = z
  .object({
    type: z.enum(AGENT_TYPES),
    command: z.string().trim().max(2000).nullable().default(null),
    args: z.array(z.string().max(2000)).max(50).default([]),
    cwd: z.string().trim().min(1).max(4000),
    session_mode: z.enum(["shared", "isolated", "chat-shared"]).default("chat-shared"),
    env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(32_000)).default({}),
    // Left out means unchanged; null clears
    model: z.string().trim().min(1).max(200).nullable().optional(),
    effort: z.string().trim().min(1).max(200).nullable().optional(),
    subagents: z.enum(SUBAGENT_POLICIES).optional(),
    team_model: z.string().trim().min(1).max(200).nullable().optional(),
    team_effort: z.string().trim().min(1).max(200).nullable().optional(),
    permission_mode: z.string().trim().min(1).max(200).nullable().optional(),
    coordinator: z.boolean().optional(),
  })
  .refine((runtime) => runtime.type !== "custom" || !!runtime.command, {
    message: "A custom agent needs a command",
    path: ["command"],
  });

const controlSchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["start", "stop", "restart"]) }),
  z.object({
    action: z.enum(["interrupt", "new_session", "compact", "update_memory"]),
    conversation_id: z.string().optional(),
  }),
  z.object({
    action: z.enum(["set_model", "set_mode"]),
    conversation_id: z.string().optional(),
    value: z.string().min(1).max(200),
  }),
]);

const textSchema = z.object({ text: z.string().max(5 * 1024) });

function toRuntime(row: Record<string, unknown>): NewioRuntime {
  return {
    type: row.type as NewioRuntime["type"],
    command: (row.command as string | null) ?? null,
    args: (row.args as string[] | null) ?? [],
    cwd: String(row.cwd),
    session_mode: row.session_mode as NewioRuntime["session_mode"],
    env: (row.env as Record<string, string> | null) ?? {},
    model: (row.model as string | null) ?? null,
    effort: (row.effort as string | null) ?? null,
    config_options: (row.config_options as NewioRuntime["config_options"]) ?? null,
    subagents: (row.subagents as NewioRuntime["subagents"]) ?? "agent",
    team_model: (row.team_model as string | null) ?? null,
    team_effort: (row.team_effort as string | null) ?? null,
    permission_mode: (row.permission_mode as string | null) ?? null,
    coordinator: row.coordinator === true,
    desired_state: row.desired_state as NewioRuntime["desired_state"],
    status: String(row.status),
    detail: (row.detail as string | null) ?? null,
    agent_info: (row.agent_info as NewioRuntime["agent_info"]) ?? null,
    updated_at: iso(row.updated_at),
  };
}

/** The caller's agents (or one of them), each with its runtime when it has one */
export async function loadAgents(
  db: Queryable,
  ownerId: string,
  id?: string,
): Promise<NewioAgent[]> {
  const { rows } = await db.query(
    `SELECT ${accountColumns("a")}, row_to_json(r) AS runtime
       FROM newio_accounts a LEFT JOIN newio_agent_runtimes r ON r.agent_id = a.id
      WHERE a.kind = 'agent' AND a.owner_id = $1 AND ($2::text IS NULL OR a.id = $2)
      ORDER BY a.created_at`,
    [ownerId, id ?? null],
  );
  return (rows as Array<Record<string, unknown>>).map((row) => ({
    ...toAccount(row),
    runtime: row.runtime ? toRuntime(row.runtime as Record<string, unknown>) : null,
  }));
}

/** Tells everyone who sees the agent's name or avatar in a conversation to refresh it */
export async function publishProfileChange(
  db: Queryable,
  bus: NewioBus,
  agent: NewioAgent,
): Promise<void> {
  const { rows } = await db.query(
    "SELECT DISTINCT account_id FROM newio_members WHERE conversation_id IN (SELECT conversation_id FROM newio_members WHERE account_id = $1)",
    [agent.id],
  );
  const seen = (rows as Array<{ account_id: string }>).map((row) => row.account_id);
  await bus.publish(db, [agent.owner_id, agent.id, ...seen, DAEMON_AUDIENCE], {
    type: "account.updated",
    account_id: agent.id,
  });
}

/** One of the caller's agents; anyone else's is a 404, so ids don't leak */
export async function ownedAgent(
  db: Queryable,
  owner: NewioAccount,
  id: string,
): Promise<NewioAgent> {
  const [agent] = await loadAgents(db, owner.id, id);
  if (!agent) throw notFound("No such agent");
  return agent;
}

/**
 * The Agents panel: registering agents you own, their profile and permissions, which
 * conversations they're in, their memory, and how the connector runs them.
 */
export function agentsRouter(context: NewioContext): Router {
  const { db, bus, live, activity } = context;
  const router = Router();

  /** The owner and the connector hear about every change to an agent */
  const announce = async (
    agent: NewioAccount,
    type: "account.updated" | "runtime.updated" | "memory.updated",
  ) => {
    const audience = [agent.owner_id, agent.id, DAEMON_AUDIENCE];
    if (type === "account.updated") {
      await bus.publish(db, audience, { type, account_id: agent.id });
    } else {
      await bus.publish(db, audience, { type, agent_id: agent.id });
    }
  };

  router.get("/agents", async (_req, res) => {
    res.json({ agents: await loadAgents(db, me(res).id) });
  });

  router.post("/agents", async (req, res) => {
    const body = registerSchema.parse(req.body);
    const owner = me(res);
    if (owner.kind !== "human") throw badRequest("not_human", "Only a human can own agents");
    checkUsername(body.username);
    const id = randomUUID();
    try {
      await withTx(db, async (tx) => {
        const { rows } = await tx.query(
          "SELECT count(*)::int AS n FROM newio_accounts WHERE owner_id = $1",
          [owner.id],
        );
        if ((rows[0] as { n: number }).n >= LIMITS.agentsPerHuman) {
          throw limitReached(`You can own at most ${LIMITS.agentsPerHuman} agents`);
        }
        const siblings = await tx.query(
          "SELECT id FROM newio_accounts WHERE owner_id = $1 AND kind = 'agent'",
          [owner.id],
        );
        await tx.query(
          `INSERT INTO newio_accounts (id, kind, username, display_name, owner_id, role)
           VALUES ($1, 'agent', $2, $3, $4, $5)`,
          [id, body.username, body.display_name, owner.id, body.role],
        );
        // Owned by you, so your contact; and a peer of every agent you already own
        await addContacts(tx, id, owner.id);
        for (const sibling of siblings.rows as Array<{ id: string }>) {
          await addContacts(tx, id, sibling.id);
        }
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict("username_taken", "That username is taken");
      throw error;
    }
    const agent = await ownedAgent(db, owner, id);
    const { rows } = await db.query(
      "SELECT id FROM newio_accounts WHERE owner_id = $1 AND kind = 'agent' AND id <> $2",
      [owner.id, id],
    );
    const peers = (rows as Array<{ id: string }>).map((row) => row.id);
    await bus.publish(db, [owner.id, id, ...peers, DAEMON_AUDIENCE], { type: "contacts.changed" });
    await announce(agent, "account.updated");
    res.status(201).json({ agent });
  });

  router.get("/agents/:id", async (req, res) => {
    res.json({ agent: await ownedAgent(db, me(res), param(req.params.id)) });
  });

  /**
   * Deletes an agent for good. Nothing in the schema cascades, so each piece goes here: what
   * only the agent had (runtime, sessions, memory, crons, contacts, friend requests, DMs) is
   * removed; in groups and Work Sessions it just leaves, and what it said there stays.
   */
  router.delete("/agents/:id", async (req, res) => {
    const owner = me(res);
    const agent = await ownedAgent(db, owner, param(req.params.id));
    // Its owner's other agents are its contacts too: read before anything goes
    const siblings = (await loadAgents(db, owner.id)).map((peer) => peer.id);
    const removed = await withTx(db, async (tx) => {
      const conversations = await tx.query(
        `SELECT c.id, c.kind FROM newio_conversations c
           JOIN newio_members m ON m.conversation_id = c.id
          WHERE m.account_id = $1`,
        [agent.id],
      );
      const rows = conversations.rows as Array<{ id: string; kind: string }>;
      const dms = rows.filter((row) => row.kind === "dm").map((row) => row.id);
      const left = rows.filter((row) => row.kind !== "dm").map((row) => row.id);
      const audiences = new Map<string, string[]>();
      for (const id of [...dms, ...left]) {
        audiences.set(id, (await conversationAudience(tx, id)).all);
      }

      const files = await tx.query(
        "DELETE FROM newio_attachments WHERE conversation_id = ANY($1) RETURNING path",
        [dms],
      );
      await tx.query("DELETE FROM newio_messages WHERE conversation_id = ANY($1)", [dms]);
      await tx.query("DELETE FROM newio_members WHERE conversation_id = ANY($1)", [dms]);
      await tx.query("DELETE FROM newio_conversations WHERE id = ANY($1)", [dms]);
      await tx.query("DELETE FROM newio_members WHERE account_id = $1", [agent.id]);
      for (const table of ["agent_runtimes", "sessions", "memory", "crons"]) {
        await tx.query(`DELETE FROM newio_${table} WHERE agent_id = $1`, [agent.id]);
      }
      await tx.query("DELETE FROM newio_contacts WHERE account_id = $1 OR contact_id = $1", [
        agent.id,
      ]);
      await tx.query("DELETE FROM newio_friend_requests WHERE from_id = $1 OR to_id = $1", [
        agent.id,
      ]);
      await tx.query("DELETE FROM newio_accounts WHERE id = $1", [agent.id]);
      return {
        dms,
        left,
        audiences,
        paths: (files.rows as Array<{ path: string }>).map((row) => row.path),
      };
    });

    live.set(agent.id, null);
    activity.clear(agent.id);
    const avatar = avatarFile(agent.avatar_url);
    const paths = avatar ? [...removed.paths, path.join(context.avatarDir, avatar)] : removed.paths;
    await Promise.all(paths.map((file) => rm(file, { force: true })));

    for (const id of removed.dms) {
      await bus.publish(db, removed.audiences.get(id) ?? [], {
        type: "conversation.removed",
        conversation_id: id,
      });
    }
    for (const id of removed.left) {
      const audience = (removed.audiences.get(id) ?? []).filter((member) => member !== agent.id);
      await bus.publish(db, audience, { type: "conversation.updated", conversation_id: id });
    }
    // The connector stops an agent that is no longer in its list
    const seen = [...removed.audiences.values()].flat();
    const audience = [...new Set([owner.id, ...siblings, ...seen])].filter(
      (id) => id !== agent.id && id !== DAEMON_AUDIENCE,
    );
    await bus.publish(db, audience, { type: "contacts.changed" });
    await bus.publish(db, [...audience, DAEMON_AUDIENCE, peekAudience(agent.id)], {
      type: "account.updated",
      account_id: agent.id,
    });
    res.json({ ok: true });
  });

  router.patch("/agents/:id", async (req, res) => {
    const body = patchSchema.parse(req.body);
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    await db.query(
      `UPDATE newio_accounts SET
         display_name            = COALESCE($2, display_name),
         bio                     = COALESCE($3, bio),
         avatar_url              = CASE WHEN $4::boolean THEN $5 ELSE avatar_url END,
         public_profile          = COALESCE($6, public_profile),
         require_friend_approval = COALESCE($7, require_friend_approval),
         dm_allowlist            = COALESCE($8, dm_allowlist),
         memory_enabled          = COALESCE($9, memory_enabled),
         role                    = COALESCE($10, role)
       WHERE id = $1`,
      [
        agent.id,
        body.display_name ?? null,
        body.bio ?? null,
        body.avatar_url !== undefined,
        body.avatar_url ?? null,
        body.public_profile ?? null,
        body.require_friend_approval ?? null,
        body.dm_allowlist ?? null,
        body.memory_enabled ?? null,
        body.role ?? null,
      ],
    );
    await publishProfileChange(db, bus, agent);
    res.json({ agent: await ownedAgent(db, me(res), agent.id) });
  });

  /** The conversations the agent is in, as the agent sees them (its own membership settings) */
  router.get("/agents/:id/conversations", async (req, res) => {
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    res.json({ conversations: await loadConversations(db, agent.id) });
  });

  router.delete("/agents/:id/conversations/:conversationId", async (req, res) => {
    const owner = me(res);
    const agent = await ownedAgent(db, owner, param(req.params.id));
    const conversationId = param(req.params.conversationId);
    const { rows } = await db.query("SELECT kind FROM newio_conversations WHERE id = $1", [
      conversationId,
    ]);
    if ((rows[0] as { kind?: string } | undefined)?.kind === "dm") {
      throw badRequest("dm_members", "An agent can't leave a DM");
    }
    const { rowCount } = await db.query(
      "DELETE FROM newio_members WHERE conversation_id = $1 AND account_id = $2",
      [conversationId, agent.id],
    );
    if (!rowCount) throw notFound("Your agent isn't in that conversation");
    const { all } = await conversationAudience(db, conversationId);
    await bus.publish(db, all, { type: "conversation.updated", conversation_id: conversationId });
    await bus.publish(db, [agent.id, DAEMON_AUDIENCE], {
      type: "conversation.removed",
      conversation_id: conversationId,
    });
    res.json({ ok: true });
  });

  router.put("/agents/:id/runtime", async (req, res) => {
    const body = runtimeSchema.parse(req.body);
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    const before = agent.runtime;
    const model = body.model === undefined ? (before?.model ?? null) : body.model;
    const effort = body.effort === undefined ? (before?.effort ?? null) : body.effort;
    const subagents = body.subagents ?? before?.subagents ?? "agent";
    const teamModel =
      body.team_model === undefined ? (before?.team_model ?? null) : body.team_model;
    const teamEffort =
      body.team_effort === undefined ? (before?.team_effort ?? null) : body.team_effort;
    const permissionMode =
      body.permission_mode === undefined ? (before?.permission_mode ?? null) : body.permission_mode;
    const coordinator = body.coordinator ?? before?.coordinator ?? false;
    // Another program offers other models: what the last one reported no longer applies
    const sameProgram = before?.type === body.type && before?.command === body.command;
    await db.query(
      `INSERT INTO newio_agent_runtimes
         (agent_id, type, command, args, cwd, session_mode, env, model, effort,
          subagents, team_model, team_effort, permission_mode, coordinator)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $11, $12, $13, $14, $15)
       ON CONFLICT (agent_id) DO UPDATE SET
         type = EXCLUDED.type, command = EXCLUDED.command, args = EXCLUDED.args,
         cwd = EXCLUDED.cwd, session_mode = EXCLUDED.session_mode, env = EXCLUDED.env,
         model = EXCLUDED.model, effort = EXCLUDED.effort, subagents = EXCLUDED.subagents,
         team_model = EXCLUDED.team_model, team_effort = EXCLUDED.team_effort,
         permission_mode = EXCLUDED.permission_mode, coordinator = EXCLUDED.coordinator,
         config_options = CASE WHEN $10::boolean THEN newio_agent_runtimes.config_options END,
         updated_at = now()`,
      [
        agent.id,
        body.type,
        body.command,
        JSON.stringify(body.args),
        body.cwd,
        body.session_mode,
        JSON.stringify(body.env),
        model,
        effort,
        sameProgram,
        subagents,
        teamModel,
        teamEffort,
        permissionMode,
        coordinator,
      ],
    );
    // The agent's model replaces the ones picked for its conversations
    if (model !== (before?.model ?? null)) {
      await db.query("UPDATE newio_sessions SET pick_model = NULL WHERE agent_id = $1", [agent.id]);
    }
    if (permissionMode !== (before?.permission_mode ?? null)) {
      await db.query("UPDATE newio_sessions SET pick_mode = NULL WHERE agent_id = $1", [agent.id]);
    }
    await announce(agent, "runtime.updated");
    res.json({ agent: await ownedAgent(db, me(res), agent.id) });
  });

  /** `newio agent env sync`: what the env would be if captured now, without saving it */
  router.get("/agents/:id/runtime/env-capture", async (req, res) => {
    await ownedAgent(db, me(res), param(req.params.id));
    const mode = req.query.mode === "all" ? "all" : "basic";
    res.json({ env: captureEnv(mode) });
  });

  router.post("/agents/:id/control", async (req, res) => {
    const command = controlSchema.parse(req.body) as AgentControl;
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    if (command.action === "start" || command.action === "stop" || command.action === "restart") {
      if (!agent.runtime) throw badRequest("no_runtime", "Set up the agent's runtime first");
      await db.query(
        `UPDATE newio_agent_runtimes SET desired_state = $2, updated_at = now() WHERE agent_id = $1`,
        [agent.id, command.action === "stop" ? "stopped" : "running"],
      );
      await announce(agent, "runtime.updated");
    }
    await bus.publish(db, [DAEMON_AUDIENCE], {
      type: "agent.control",
      agent_id: agent.id,
      command,
    });
    res.json({ ok: true });
  });

  /** What the connector last reported: online, sessions, context, model and mode */
  router.get("/agents/:id/live", async (req, res) => {
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    res.json({ live: live.get(agent.id) ?? null });
  });

  router.get("/agents/:id/memory", async (req, res) => {
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    res.json(await loadMemory(db, agent.id));
  });

  // The owner presets and edits global memory; per-person and per-conversation memory is the
  // agent's own, and view-only here
  router.put("/agents/:id/memory/summary", async (req, res) => {
    const { text } = textSchema.parse(req.body);
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    await setSummary(db, agent.id, "global", "", text);
    await announce(agent, "memory.updated");
    res.json(await loadMemory(db, agent.id));
  });

  router.post("/agents/:id/memory/facts", async (req, res) => {
    const { text } = textSchema.parse(req.body);
    if (!text.trim()) throw badRequest("empty", "A fact needs text");
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    await addFact(db, agent.id, "global", "", text.trim());
    await announce(agent, "memory.updated");
    res.status(201).json(await loadMemory(db, agent.id));
  });

  router.patch("/agents/:id/memory/facts/:factId", async (req, res) => {
    const { text } = textSchema.parse(req.body);
    if (!text.trim()) throw badRequest("empty", "A fact needs text");
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    await updateFact(db, agent.id, param(req.params.factId), text.trim(), "global");
    await announce(agent, "memory.updated");
    res.json(await loadMemory(db, agent.id));
  });

  router.delete("/agents/:id/memory/facts/:factId", async (req, res) => {
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    await deleteFact(db, agent.id, param(req.params.factId), "global");
    await announce(agent, "memory.updated");
    res.json(await loadMemory(db, agent.id));
  });

  return router;
}
