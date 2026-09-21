import type { Dirent } from "node:fs";
import { access, constants, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";

export const MAX_LISTED_FOLDERS = 500;

/** An error a route should answer with, rather than the generic 500. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

/**
 * `~` and `~/x` mean the home directory. `~user` would need a passwd lookup, which is not worth
 * having for a picker, so it is left alone and fails the absolute-path check like any other
 * unrecognised form.
 */
export function expandHome(input: string, home: string): string {
  if (input === "~") return home;
  if (input.startsWith("~/")) return path.join(home, input.slice(2));
  return input;
}

/** The absolute form of a folder the user typed, or null when it cannot mean one. */
export function toAbsolute(input: string, home: string): string | null {
  const expanded = expandHome(input.trim(), home);
  return path.isAbsolute(expanded) ? path.resolve(expanded) : null;
}

export interface ResolvedFolder {
  /** Canonical (symlinks resolved) when the folder exists, else the normalised absolute path */
  path: string;
  exists: boolean;
  isDirectory: boolean;
  /** Can be listed and entered by the user running this server, and so by the agents */
  readable: boolean;
}

export async function resolveFolder(input: string, home: string): Promise<ResolvedFolder> {
  const absolute = toAbsolute(input, home);
  if (absolute === null) throw new HttpError(400, `Not an absolute path: ${input}`);

  let canonical: string;
  try {
    canonical = await realpath(absolute);
  } catch {
    return { path: absolute, exists: false, isDirectory: false, readable: false };
  }

  const info = await stat(canonical);
  if (!info.isDirectory()) {
    return { path: canonical, exists: true, isDirectory: false, readable: false };
  }
  const readable = await access(canonical, constants.R_OK | constants.X_OK).then(
    () => true,
    () => false,
  );
  return { path: canonical, exists: true, isDirectory: true, readable };
}

export interface FolderEntry {
  name: string;
  path: string;
}

export interface FolderListing {
  path: string;
  /** null at the filesystem root */
  parent: string | null;
  entries: FolderEntry[];
  /** More folders exist than were returned */
  truncated: boolean;
}

/**
 * The subfolders of a folder, for a picker. Names only: files are never listed and nothing inside
 * them is read. A symlink to a folder counts as a folder, since that is how people lay out projects.
 */
export async function listFolders(
  input: string,
  home: string,
  options: { hidden?: boolean } = {},
): Promise<FolderListing> {
  const resolved = await resolveFolder(input, home);
  if (!resolved.exists) throw new HttpError(404, `No such folder: ${resolved.path}`);
  if (!resolved.isDirectory) throw new HttpError(400, `Not a folder: ${resolved.path}`);
  if (!resolved.readable) throw new HttpError(403, `Cannot read this folder: ${resolved.path}`);

  let dirents: Dirent[];
  try {
    dirents = await readdir(resolved.path, { withFileTypes: true });
  } catch {
    throw new HttpError(403, `Cannot read this folder: ${resolved.path}`);
  }

  const candidates = dirents.filter((d) => options.hidden || !d.name.startsWith("."));
  const folders: FolderEntry[] = [];
  for (const dirent of candidates) {
    const full = path.join(resolved.path, dirent.name);
    const isFolder = dirent.isDirectory()
      ? true
      : dirent.isSymbolicLink()
        ? await stat(full).then(
            (info) => info.isDirectory(),
            () => false, // a dangling link
          )
        : false;
    if (isFolder) folders.push({ name: dirent.name, path: full });
  }

  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const parent = path.dirname(resolved.path);
  return {
    path: resolved.path,
    parent: parent === resolved.path ? null : parent,
    entries: folders.slice(0, MAX_LISTED_FOLDERS),
    truncated: folders.length > MAX_LISTED_FOLDERS,
  };
}
