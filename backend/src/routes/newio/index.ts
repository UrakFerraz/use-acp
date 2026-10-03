import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import type { Queryable } from "../../db.ts";
import { ActivityBuffer } from "../../newio/activity-buffer.ts";
import { requireAccount } from "../../newio/auth.ts";
import { NewioBus } from "../../newio/bus.ts";
import { loadDaemonToken } from "../../newio/daemon-token.ts";
import { newioErrorHandler } from "../../newio/errors.ts";
import { LiveStore } from "../../newio/live.ts";
import { accountsRouter, publicAccountsRouter } from "./accounts.ts";
import { agentToolsRouter } from "./agent-tools.ts";
import { agentsRouter } from "./agents.ts";
import { attachmentsRouter } from "./attachments.ts";
import { avatarFilesRouter, avatarsRouter } from "./avatars.ts";
import { contactsRouter } from "./contacts.ts";
import type { NewioContext } from "./context.ts";
import { conversationsRouter } from "./conversations.ts";
import { daemonRouter } from "./daemon.ts";
import { messagesRouter } from "./messages.ts";
import { peekRouter } from "./peek.ts";
import { streamRouter } from "./stream.ts";

export interface NewioOptions {
  bus?: NewioBus;
  mediaDir?: string;
  avatarDir?: string;
  /** The connector's secret; read from (or written to) NEWIO_HOME/daemon-token when absent */
  daemonToken?: string;
  live?: LiveStore;
}

/** Where Newio keeps files when nothing says otherwise */
export const NEWIO_HOME = process.env.NEWIO_HOME ?? path.join(os.homedir(), ".newio-demo");

/** Avatars live inside the project (backend/data, gitignored) so they stay with the checkout */
const AVATAR_DIR = fileURLToPath(new URL("../../../data/newio/avatars", import.meta.url));

/** Newio's API, mounted under /api/newio. See demo/NEWIO-PLAN.md. */
export function newioRouter(db: Queryable, options: NewioOptions = {}): Router {
  // Only read (or first written) when the connector calls, so routers built in tests touch no files
  let token: string | undefined;
  const context: NewioContext = {
    db,
    bus: options.bus ?? new NewioBus(),
    mediaDir: options.mediaDir ?? process.env.NEWIO_MEDIA_DIR ?? path.join(NEWIO_HOME, "media"),
    avatarDir: options.avatarDir ?? process.env.NEWIO_AVATAR_DIR ?? AVATAR_DIR,
    live: options.live ?? new LiveStore(),
    activity: new ActivityBuffer(),
    daemonToken: () => {
      token ??= options.daemonToken ?? loadDaemonToken(NEWIO_HOME);
      return token;
    },
  };

  const authed = Router();
  authed.use(requireAccount(db));
  authed.use(accountsRouter(context));
  authed.use(contactsRouter(context));
  authed.use(agentsRouter(context));
  authed.use(avatarsRouter(context));
  authed.use("/peek/:agentId", peekRouter(context));
  authed.use(conversationsRouter(context));
  authed.use(messagesRouter(context));
  authed.use(attachmentsRouter(context));
  authed.use(streamRouter(context));

  const router = Router();
  // The connector and agents' MCP servers authenticate with their own tokens, not an account
  router.use("/newio/daemon", daemonRouter(context));
  router.use("/newio/agent", agentToolsRouter(context));
  router.use("/newio", publicAccountsRouter(context));
  router.use("/newio", avatarFilesRouter(context));
  router.use("/newio", authed);
  router.use("/newio", newioErrorHandler);
  return router;
}
