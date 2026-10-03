import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import express, { Router } from "express";
import { me } from "../../newio/auth.ts";
import type { NewioAttachment } from "../../newio/contract.ts";
import { badRequest, notFound } from "../../newio/errors.ts";
import { LIMITS } from "../../newio/limits.ts";
import { membership } from "../../newio/queries.ts";
import { type NewioContext, param } from "./context.ts";

/** A filename safe to keep: no directories, no control characters */
export function safeFilename(raw: string): string {
  const base = [...path.basename(raw.replaceAll("\\", "/"))]
    .filter((char) => char.charCodeAt(0) >= 0x20)
    .join("");
  return base.slice(0, 200) || "file";
}

/**
 * Uploads are the raw request body (no multipart parser): `POST /attachments?conversation_id=…`
 * with the file's name in `x-filename`. The message that carries it references its key.
 */
export function attachmentsRouter({ db, mediaDir }: NewioContext): Router {
  const router = Router();
  const raw = express.raw({ type: () => true, limit: LIMITS.attachmentBytes });

  router.post("/attachments", raw, async (req, res) => {
    const uploader = me(res);
    const conversationId =
      typeof req.query.conversation_id === "string" ? req.query.conversation_id : "";
    if (!(await membership(db, conversationId, uploader.id)))
      throw notFound("No such conversation");
    const data = req.body as Buffer;
    if (!Buffer.isBuffer(data) || data.length === 0)
      throw badRequest("empty", "No file in the body");

    const key = randomUUID();
    const filename = safeFilename(decodeURIComponent(req.get("x-filename") ?? "file"));
    const mime = req.get("content-type") ?? "application/octet-stream";
    await mkdir(mediaDir, { recursive: true });
    const file = path.join(mediaDir, key);
    await writeFile(file, data);
    await db.query(
      `INSERT INTO newio_attachments (key, conversation_id, uploader_id, filename, mime, size, path)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [key, conversationId, uploader.id, filename, mime, data.length, file],
    );
    const attachment: NewioAttachment = { key, filename, mime, size: data.length };
    res.status(201).json({ attachment });
  });

  router.get("/attachments/:key", async (req, res) => {
    const viewer = me(res);
    const { rows } = await db.query("SELECT * FROM newio_attachments WHERE key = $1", [
      param(req.params.key),
    ]);
    const row = rows[0] as
      | { conversation_id: string; path: string; filename: string; mime: string }
      | undefined;
    if (!row || !(await membership(db, row.conversation_id, viewer.id))) {
      throw notFound("No such attachment");
    }
    res.type(row.mime);
    // Images and PDFs show inline; everything else downloads under its own name
    const inline = /^(image\/|application\/pdf)/.test(row.mime) && req.query.download === undefined;
    res.setHeader(
      "content-disposition",
      `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
    );
    res.sendFile(row.path);
  });

  return router;
}
