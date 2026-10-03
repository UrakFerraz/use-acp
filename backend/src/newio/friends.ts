import { randomUUID } from "node:crypto";
import type { Queryable } from "../db.ts";
import type { NewioBus } from "./bus.ts";
import type { FriendRequestStatus, NewioAccount, NewioFriendRequest } from "./contract.ts";
import { iso, toProfile, withTx } from "./db.ts";
import { badRequest, conflict, limitReached } from "./errors.ts";
import { LIMITS } from "./limits.ts";
import { accountAudience, addContacts, areContacts, contactCount } from "./queries.ts";

/** A request still waiting for an answer; an expired one is treated as gone */
export const OPEN = "status IN ('pending', 'awaiting_owner') AND expires_at > now()";

export async function loadRequests(
  db: Queryable,
  where: string,
  values: unknown[],
): Promise<NewioFriendRequest[]> {
  const { rows } = await db.query(
    `SELECT r.id, r.note, r.status, r.created_at, r.expires_at,
            row_to_json(f) AS from_account, row_to_json(t) AS to_account
       FROM newio_friend_requests r
       JOIN newio_accounts f ON f.id = r.from_id
       JOIN newio_accounts t ON t.id = r.to_id
      WHERE ${where}
      ORDER BY r.created_at DESC`,
    values,
  );
  return (rows as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    from: toProfile(row.from_account as Record<string, unknown>),
    to: toProfile(row.to_account as Record<string, unknown>),
    note: String(row.note),
    status: row.status as FriendRequestStatus,
    created_at: iso(row.created_at),
    expires_at: iso(row.expires_at),
  }));
}

/** Tells both ends (and their owners, and the connector for agents) what changed */
export async function announceFriends(
  db: Queryable,
  bus: NewioBus,
  ids: string[],
  contactsToo: boolean,
): Promise<void> {
  const audience = await accountAudience(db, ids);
  await bus.publish(db, audience, { type: "friend_requests.changed", account_ids: ids });
  if (contactsToo) await bus.publish(db, audience, { type: "contacts.changed" });
}

/**
 * Asks `target` to be `sender`'s contact. Asking someone who already asked you accepts their
 * request; an agent whose owner approves its requests gets one awaiting the owner.
 */
export async function sendFriendRequest(
  db: Queryable,
  bus: NewioBus,
  sender: NewioAccount,
  target: NewioAccount,
  note: string,
): Promise<"accepted" | "pending" | "awaiting_owner"> {
  if (target.id === sender.id) throw badRequest("self", "You can't befriend yourself");
  if (await areContacts(db, sender.id, target.id)) {
    throw conflict("already_contacts", `@${target.username} is already a contact`);
  }
  if ((await contactCount(db, sender.id)) >= LIMITS.contactsPerAccount) {
    throw limitReached(`An account can have at most ${LIMITS.contactsPerAccount} contacts`);
  }
  const status = await withTx(db, async (tx) => {
    const reverse = await tx.query(
      `UPDATE newio_friend_requests SET status = 'accepted', resolved_at = now()
        WHERE from_id = $1 AND to_id = $2 AND status = 'pending' AND expires_at > now()
        RETURNING id`,
      [target.id, sender.id],
    );
    if (reverse.rows.length > 0) {
      await addContacts(tx, sender.id, target.id);
      return "accepted" as const;
    }
    const open = await tx.query(
      `SELECT 1 FROM newio_friend_requests WHERE from_id = $1 AND to_id = $2 AND ${OPEN}`,
      [sender.id, target.id],
    );
    if (open.rows.length > 0) throw conflict("already_requested", "Request already sent");
    const next =
      target.kind === "agent" && target.require_friend_approval ? "awaiting_owner" : "pending";
    await tx.query(
      `INSERT INTO newio_friend_requests (id, from_id, to_id, note, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + $6 * interval '1 millisecond')`,
      [randomUUID(), sender.id, target.id, note, next, LIMITS.friendRequestTtlMs],
    );
    return next;
  });
  await announceFriends(db, bus, [sender.id, target.id], status === "accepted");
  return status;
}

/** Accepts or rejects an open request; whether the caller may is the caller's to check */
export async function resolveFriendRequest(
  db: Queryable,
  bus: NewioBus,
  request: NewioFriendRequest,
  accept: boolean,
): Promise<void> {
  await withTx(db, async (tx) => {
    await tx.query(
      "UPDATE newio_friend_requests SET status = $2, resolved_at = now() WHERE id = $1",
      [request.id, accept ? "accepted" : "rejected"],
    );
    if (accept) await addContacts(tx, request.from.id, request.to.id);
  });
  await announceFriends(db, bus, [request.from.id, request.to.id], accept);
}
