import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { me } from "../../newio/auth.ts";
import {
  accountColumns,
  isUniqueViolation,
  profileOf,
  toAccount,
  toProfile,
} from "../../newio/db.ts";
import { badRequest, conflict } from "../../newio/errors.ts";
import { LIMITS } from "../../newio/limits.ts";
import { accountAudience, requireUsername } from "../../newio/queries.ts";
import { isValidUsername, USERNAME_HINT } from "../../newio/username.ts";
import { type NewioContext, param } from "./context.ts";

const createSchema = z.object({
  username: z.string().trim(),
  display_name: z.string().trim().min(1).max(60),
});

const patchSchema = z.object({
  display_name: z.string().trim().min(1).max(60).optional(),
  bio: z.string().max(LIMITS.bioChars).optional(),
  avatar_url: z.string().max(2000).nullable().optional(),
  public_profile: z.boolean().optional(),
});

/** Validates a username, or says why it can't be used */
export function checkUsername(username: string): void {
  if (!isValidUsername(username)) throw badRequest("invalid_username", USERNAME_HINT);
}

/** The local human accounts the sign-in picker offers, and creating one. No auth: it's local. */
export function publicAccountsRouter({ db }: NewioContext): Router {
  const router = Router();

  router.get("/accounts", async (_req, res) => {
    const { rows } = await db.query(
      `SELECT ${accountColumns("a")} FROM newio_accounts a WHERE a.kind = 'human'
        ORDER BY a.created_at`,
    );
    res.json({ accounts: (rows as Array<Record<string, unknown>>).map(toAccount) });
  });

  router.post("/accounts", async (req, res) => {
    const body = createSchema.parse(req.body);
    checkUsername(body.username);
    try {
      const { rows } = await db.query(
        `INSERT INTO newio_accounts (id, kind, username, display_name)
         VALUES ($1, 'human', $2, $3) RETURNING *`,
        [randomUUID(), body.username, body.display_name],
      );
      res.status(201).json({ account: toAccount(rows[0] as Record<string, unknown>) });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict("username_taken", "That username is taken");
      throw error;
    }
  });

  return router;
}

/** The signed-in account and looking others up */
export function accountsRouter({ db, bus }: NewioContext): Router {
  const router = Router();

  router.get("/me", (_req, res) => {
    res.json({ account: me(res) });
  });

  router.patch("/me", async (req, res) => {
    const body = patchSchema.parse(req.body);
    const account = me(res);
    const { rows } = await db.query(
      `UPDATE newio_accounts SET
         display_name   = COALESCE($2, display_name),
         bio            = COALESCE($3, bio),
         avatar_url     = CASE WHEN $4::boolean THEN $5 ELSE avatar_url END,
         public_profile = COALESCE($6, public_profile)
       WHERE id = $1 RETURNING *`,
      [
        account.id,
        body.display_name ?? null,
        body.bio ?? null,
        body.avatar_url !== undefined,
        body.avatar_url ?? null,
        body.public_profile ?? null,
      ],
    );
    await bus.publish(db, await accountAudience(db, [account.id]), {
      type: "account.updated",
      account_id: account.id,
    });
    res.json({ account: toAccount(rows[0] as Record<string, unknown>) });
  });

  router.get("/users", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().replace(/^@/, "") : "";
    if (!q) {
      res.json({ users: [] });
      return;
    }
    const { rows } = await db.query(
      `SELECT ${accountColumns("a")} FROM newio_accounts a
        WHERE (a.username ILIKE $1 OR a.display_name ILIKE $1) AND a.id <> $2
        ORDER BY lower(a.username) LIMIT 20`,
      [`%${q.replace(/[%_\\]/g, "\\$&")}%`, me(res).id],
    );
    res.json({ users: (rows as Array<Record<string, unknown>>).map(toProfile) });
  });

  router.get("/users/:username", async (req, res) => {
    const account = await requireUsername(db, param(req.params.username));
    res.json({ user: profileOf(account) });
  });

  return router;
}
