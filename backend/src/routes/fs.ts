import { homedir } from "node:os";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import { HttpError, listFolders, resolveFolder, toAbsolute } from "../fs/folders.ts";

/** Whether `target` is `root` or somewhere under it */
export function isWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/**
 * Lets the demo's folder picker see the machine the agents run on. It answers only with folder
 * names, never file names or contents.
 *
 * With a `root` (FS_ROOT, deployed: /workspaces) the picker starts there, `~` means it, and any
 * folder outside it, symlinks followed, is refused. Without one it sees the whole machine from
 * the home folder, as on a developer's own computer.
 */
export function fsRouter(options: { root?: string | null } = {}): Router {
  const root = options.root ?? null;
  const home = root ?? homedir();

  const folderPath = z
    .string()
    .min(1)
    .max(4096)
    .refine((value) => toAbsolute(value, home) !== null, {
      message: "Must be an absolute path, or start with ~",
    });
  const resolveQuery = z.object({ path: folderPath });
  const listQuery = z.object({
    path: folderPath,
    hidden: z.preprocess((v) => v === "1" || v === "true", z.boolean()),
  });

  /** Refuses a folder outside the root: both as typed and where its links lead */
  const guard = async (input: string) => {
    if (root === null) return;
    const absolute = toAbsolute(input, home) as string;
    const resolved = await resolveFolder(input, home);
    if (!isWithin(root, absolute) || !isWithin(root, resolved.path)) {
      throw new HttpError(403, `Outside ${root}: ${absolute}`);
    }
  };

  const router = Router();

  router.get("/fs/resolve", async (req, res) => {
    const { path: input } = resolveQuery.parse(req.query);
    await guard(input);
    res.json({ ...(await resolveFolder(input, home)), home });
  });

  router.get("/fs/list", async (req, res) => {
    const { path: input, hidden } = listQuery.parse(req.query);
    await guard(input);
    const listing = await listFolders(input, home, { hidden });
    // The root is as far up as the picker goes. A link under it that leads outside is listed,
    // and refused when opened (guard follows links)
    const parent = root !== null && listing.path === root ? null : listing.parent;
    res.json({ ...listing, parent, home });
  });

  return router;
}
