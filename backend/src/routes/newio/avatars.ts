import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import express, { type RequestHandler, Router } from "express";
import { me } from "../../newio/auth.ts";
import { badRequest, NewioError, notFound } from "../../newio/errors.ts";
import { LIMITS } from "../../newio/limits.ts";
import { ownedAgent, publishProfileChange } from "./agents.ts";
import { type NewioContext, param } from "./context.ts";

/** The image types an avatar may be. No SVG: it can carry script. */
const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

const AVATAR_PATH = "/api/newio/avatars/";
/** The only names this stores, so a request can never reach outside the folder */
const FILE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(png|jpg|webp|gif)$/;

/** The stored file behind an avatar URL, or null when the URL isn't one of ours */
export function avatarFile(url: string | null): string | null {
  if (!url?.startsWith(AVATAR_PATH)) return null;
  const name = url.slice(AVATAR_PATH.length);
  return FILE.test(name) ? name : null;
}

const raw = express.raw({ type: () => true, limit: LIMITS.avatarBytes });

/** The raw body, with the parser's size refusal turned into one the page can show */
const imageBody: RequestHandler = (req, res, next) => {
  raw(req, res, (error?: unknown) => {
    if ((error as { type?: string } | undefined)?.type !== "entity.too.large") {
      next(error);
      return;
    }
    const megabytes = LIMITS.avatarBytes / (1024 * 1024);
    next(new NewioError(413, "too_large", `An avatar can be at most ${megabytes} MB`));
  });
};

/**
 * An agent's avatar, uploaded by its owner as the raw request body (like attachments) and kept
 * as a file in `avatarDir`. The account's `avatar_url` points at `GET /avatars/<file>`.
 */
export function avatarsRouter({ db, bus, avatarDir }: NewioContext): Router {
  const router = Router();
  const replace = async (agentId: string, previous: string | null, url: string | null) => {
    await db.query("UPDATE newio_accounts SET avatar_url = $2 WHERE id = $1", [agentId, url]);
    const old = avatarFile(previous);
    if (old) await rm(path.join(avatarDir, old), { force: true });
  };

  router.post("/agents/:id/avatar", imageBody, async (req, res) => {
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    const extension = EXTENSIONS[(req.get("content-type") ?? "").split(";")[0]?.trim() ?? ""];
    if (!extension) throw badRequest("not_an_image", "An avatar is a PNG, JPEG, WebP or GIF image");
    const data = req.body as Buffer;
    if (!Buffer.isBuffer(data) || data.length === 0)
      throw badRequest("empty", "No file in the body");

    const name = `${randomUUID()}.${extension}`;
    await mkdir(avatarDir, { recursive: true });
    await writeFile(path.join(avatarDir, name), data);
    await replace(agent.id, agent.avatar_url, `${AVATAR_PATH}${name}`);
    await publishProfileChange(db, bus, agent);
    res.status(201).json({ agent: await ownedAgent(db, me(res), agent.id) });
  });

  router.delete("/agents/:id/avatar", async (req, res) => {
    const agent = await ownedAgent(db, me(res), param(req.params.id));
    await replace(agent.id, agent.avatar_url, null);
    await publishProfileChange(db, bus, agent);
    res.json({ agent: await ownedAgent(db, me(res), agent.id) });
  });

  return router;
}

/**
 * Serves avatar files without an account: an `<img>` can't send the account header, and a
 * profile picture is shown to everyone who sees the agent anyway.
 */
export function avatarFilesRouter({ avatarDir }: NewioContext): Router {
  const router = Router();

  router.get("/avatars/:file", (req, res, next) => {
    const name = param(req.params.file);
    if (!FILE.test(name)) throw notFound("No such avatar");
    // A new upload gets a new name, so a file never changes
    res.sendFile(name, { root: avatarDir, maxAge: "365d", immutable: true }, (error) => {
      if (!error) return;
      if (res.headersSent) next(error);
      else next(notFound("No such avatar"));
    });
  });

  return router;
}
