import { homedir } from "node:os";
import { Router } from "express";
import { z } from "zod";
import { listFolders, resolveFolder, toAbsolute } from "../fs/folders.ts";

const HOME = homedir();

const folderPath = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => toAbsolute(value, HOME) !== null, {
    message: "Must be an absolute path, or start with ~",
  });

const resolveQuery = z.object({ path: folderPath });
const listQuery = z.object({
  path: folderPath,
  hidden: z.preprocess((v) => v === "1" || v === "true", z.boolean()),
});

/**
 * Lets the demo's folder picker see the machine the agents run on. The backend binds to loopback
 * and answers only with folder names, never file names or contents.
 */
export function fsRouter(): Router {
  const router = Router();

  router.get("/fs/resolve", async (req, res) => {
    const { path } = resolveQuery.parse(req.query);
    res.json({ ...(await resolveFolder(path, HOME)), home: HOME });
  });

  router.get("/fs/list", async (req, res) => {
    const { path, hidden } = listQuery.parse(req.query);
    res.json({ ...(await listFolders(path, HOME, { hidden })), home: HOME });
  });

  return router;
}
