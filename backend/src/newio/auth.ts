import type { RequestHandler, Response } from "express";
import type { Queryable } from "../db.ts";
import type { NewioAccount } from "./contract.ts";
import { accountColumns, toAccount } from "./db.ts";
import { NewioError } from "./errors.ts";

/** The header a human's browser sends: the local account picked in the UI */
export const ACCOUNT_HEADER = "x-newio-account";

/**
 * Local-only identity: the caller names its account, and is trusted. The backend listens on
 * loopback (backend/src/config.ts), and this is a demo, not production auth. EventSource and
 * <img>/download links cannot set headers, so `?as=<accountId>` works too.
 */
export function requireAccount(db: Queryable): RequestHandler {
  return async (req, res, next) => {
    try {
      const header = req.get(ACCOUNT_HEADER);
      const query = typeof req.query.as === "string" ? req.query.as : undefined;
      const id = header ?? query;
      if (!id) throw new NewioError(401, "unauthenticated", `Send ${ACCOUNT_HEADER}`);
      const { rows } = await db.query(
        `SELECT ${accountColumns("a")} FROM newio_accounts a WHERE a.id = $1`,
        [id],
      );
      const row = rows[0] as Record<string, unknown> | undefined;
      if (!row) throw new NewioError(401, "unauthenticated", "Unknown account");
      res.locals.account = toAccount(row);
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** The account `requireAccount` resolved for this request */
export function me(res: Response): NewioAccount {
  return res.locals.account as NewioAccount;
}
