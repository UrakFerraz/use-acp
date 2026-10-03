import { Router } from "express";
import { z } from "zod";
import type { Queryable } from "../../db.ts";
import { me } from "../../newio/auth.ts";
import type { NewioAccount } from "../../newio/contract.ts";
import { conflict, forbidden, notFound } from "../../newio/errors.ts";
import {
  announceFriends,
  loadRequests,
  OPEN,
  resolveFriendRequest,
  sendFriendRequest,
} from "../../newio/friends.ts";
import {
  accountAudience,
  accountById,
  listContacts,
  requireUsername,
} from "../../newio/queries.ts";
import { arePeers } from "../../newio/rules.ts";
import { type NewioContext, param } from "./context.ts";

const requestSchema = z.object({
  username: z.string().trim().min(1),
  note: z.string().max(500).default(""),
});

/**
 * Whose requests the caller is acting on: their own, or, with `?for=<agentId>`, an agent they
 * own (the Agents panel answers friend requests on the agent's behalf).
 */
async function subject(db: Queryable, caller: NewioAccount, forId: unknown): Promise<NewioAccount> {
  if (typeof forId !== "string" || !forId || forId === caller.id) return caller;
  const agent = await accountById(db, forId);
  if (!agent || agent.owner_id !== caller.id) throw forbidden("Not your agent");
  return agent;
}

export function contactsRouter({ db, bus }: NewioContext): Router {
  const router = Router();

  router.get("/contacts", async (req, res) => {
    const account = await subject(db, me(res), req.query.for);
    res.json({ contacts: await listContacts(db, account.id) });
  });

  router.delete("/contacts/:username", async (req, res) => {
    const account = await subject(db, me(res), req.query.for);
    const other = await requireUsername(db, param(req.params.username));
    if (arePeers(account, other))
      throw conflict("peer", "Agents with the same owner stay contacts");
    await db.query(
      `DELETE FROM newio_contacts
        WHERE (account_id = $1 AND contact_id = $2) OR (account_id = $2 AND contact_id = $1)`,
      [account.id, other.id],
    );
    await bus.publish(db, await accountAudience(db, [account.id, other.id]), {
      type: "contacts.changed",
    });
    res.json({ ok: true });
  });

  router.get("/friend-requests", async (req, res) => {
    const account = await subject(db, me(res), req.query.for);
    const [incoming, outgoing] = await Promise.all([
      loadRequests(db, `r.to_id = $1 AND r.${OPEN}`, [account.id]),
      loadRequests(db, `r.from_id = $1 AND r.${OPEN}`, [account.id]),
    ]);
    res.json({ incoming, outgoing });
  });

  router.post("/friend-requests", async (req, res) => {
    const body = requestSchema.parse(req.body);
    const sender = await subject(db, me(res), req.query.for);
    const target = await requireUsername(db, body.username);
    const status = await sendFriendRequest(db, bus, sender, target, body.note);
    res.status(201).json({ status });
  });

  const answer = (accept: boolean) =>
    router.post(`/friend-requests/:id/${accept ? "accept" : "reject"}`, async (req, res) => {
      const caller = me(res);
      const [request] = await loadRequests(db, `r.id = $1 AND r.${OPEN}`, [param(req.params.id)]);
      if (!request) throw notFound("No open friend request with that id");
      const recipient = request.to;
      const isRecipient = recipient.id === caller.id && request.status === "pending";
      // The owner answers for their agent, whether or not approval is required
      const isOwner = recipient.kind === "agent" && recipient.owner_id === caller.id;
      if (!isRecipient && !isOwner) throw forbidden("Only the recipient or its owner can answer");

      await resolveFriendRequest(db, bus, request, accept);
      res.json({ status: accept ? "accepted" : "rejected" });
    });
  answer(true);
  answer(false);

  router.delete("/friend-requests/:id", async (req, res) => {
    const caller = me(res);
    const [request] = await loadRequests(db, `r.id = $1 AND r.${OPEN}`, [param(req.params.id)]);
    if (!request) throw notFound("No open friend request with that id");
    if (request.from.id !== caller.id) throw forbidden("Only the sender can cancel a request");
    await db.query(
      "UPDATE newio_friend_requests SET status = 'cancelled', resolved_at = now() WHERE id = $1",
      [request.id],
    );
    await announceFriends(db, bus, [request.from.id, request.to.id], false);
    res.json({ status: "cancelled" });
  });

  return router;
}
