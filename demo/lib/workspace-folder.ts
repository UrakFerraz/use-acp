import type { ResolvedFolder } from "../../backend/src/contract.ts";
import { DEPLOYMENT } from "./deployment.ts";

/**
 * The pure parts of the workspace-folder picker: what counts as a usable folder, how a path is
 * shown and compared, the recent-folders list, and reading and writing them safely.
 */

/** Where a session starts until a folder is picked: /tmp, or the deployment's (deployment.ts) */
export const DEFAULT_FOLDER = DEPLOYMENT.defaultFolder;
export const MAX_RECENT_FOLDERS = 5;

const FOLDER_KEY = "acp-demo:cwd";
const FOLDERS_KEY = "acp-demo:cwd-by-agent";
const RECENT_KEY = "acp-demo:recent-cwds";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** Collapses repeated and trailing slashes, so two spellings of one folder compare equal. */
export function normalizeFolder(path: string): string {
  const collapsed = path.trim().replace(/\/{2,}/g, "/");
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, "") : collapsed;
}

export function sameFolder(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && normalizeFolder(a) === normalizeFolder(b);
}

/** The last segment: what a chip or a tab has room for. */
export function folderName(path: string): string {
  const normalized = normalizeFolder(path);
  if (normalized === "/") return "/";
  return normalized.slice(normalized.lastIndexOf("/") + 1) || normalized;
}

/**
 * A path for display: the home directory as `~`, and when it is still too long, its head
 * replaced by an ellipsis so the end, which is the part that tells folders apart, survives.
 */
export function displayFolder(path: string, home?: string | null, max = 36): string {
  let shown = normalizeFolder(path);
  const base = home ? normalizeFolder(home) : null;
  if (base && (shown === base || shown.startsWith(`${base}/`))) {
    shown = `~${shown.slice(base.length)}`;
  }
  if (shown.length <= max) return shown;

  const segments = shown.split("/").filter(Boolean);
  let tail = segments.pop() ?? shown;
  // Keep adding segments from the right while they fit
  while (segments.length > 0) {
    const next = `${segments[segments.length - 1]}/${tail}`;
    if (next.length + 2 > max) break;
    tail = next;
    segments.pop();
  }
  return `…/${tail}`;
}

/** `/a/b` as [{"/", "/"}, {"a", "/a"}, {"b", "/a/b"}], each clickable. */
export function breadcrumbs(path: string): Array<{ name: string; path: string }> {
  const parts = path.split("/").filter(Boolean);
  const crumbs = [{ name: "/", path: "/" }];
  let current = "";
  for (const part of parts) {
    current += `/${part}`;
    crumbs.push({ name: part, path: current });
  }
  return crumbs;
}

/**
 * What can be trusted when the backend cannot be asked: only a path that is already absolute,
 * since `~` cannot be expanded without knowing the home directory. Returns null otherwise.
 */
export function unverifiedFolder(input: string): string | null {
  const trimmed = input.trim();
  return trimmed.startsWith("/") ? normalizeFolder(trimmed) : null;
}

export type FolderCheck = { ok: true; path: string } | { ok: false; message: string };

/** Whether a resolved folder is one an agent can work in, and if not, why, in words for the user. */
export function checkResolved(folder: ResolvedFolder): FolderCheck {
  if (!folder.exists) return { ok: false, message: `This folder does not exist: ${folder.path}` };
  if (!folder.isDirectory)
    return { ok: false, message: `This is a file, not a folder: ${folder.path}` };
  if (!folder.readable) return { ok: false, message: `This folder cannot be read: ${folder.path}` };
  return { ok: true, path: folder.path };
}

// ---------------------------------------------------------------------------
// Recent folders
// ---------------------------------------------------------------------------

/** Most recent first, without repeats, capped. Re-using a folder moves it to the front. */
export function addRecent(recent: string[], path: string, max = MAX_RECENT_FOLDERS): string[] {
  const normalized = normalizeFolder(path);
  return [normalized, ...recent.filter((p) => !sameFolder(p, normalized))].slice(0, max);
}

// ---------------------------------------------------------------------------
// Storage. Blocked or full storage is normal (private windows, quotas), so nothing here throws.
// ---------------------------------------------------------------------------

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readStoredFolder(store: Store | null = defaultStore()): string {
  try {
    const value = store?.getItem(FOLDER_KEY);
    return value?.startsWith("/") ? normalizeFolder(value) : DEFAULT_FOLDER;
  } catch {
    return DEFAULT_FOLDER;
  }
}

export function storeFolder(path: string, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(FOLDER_KEY, path);
  } catch {}
}

/** Each agent's own folder, by agent id. Anything not an absolute path is dropped. */
export function readStoredFolders(store: Store | null = defaultStore()): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(FOLDERS_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const folders: Record<string, string> = {};
    for (const [agentId, path] of Object.entries(parsed)) {
      if (typeof path === "string" && path.startsWith("/"))
        folders[agentId] = normalizeFolder(path);
    }
    return folders;
  } catch {
    return {};
  }
}

export function storeFolders(
  folders: Record<string, string>,
  store: Store | null = defaultStore(),
): void {
  try {
    store?.setItem(FOLDERS_KEY, JSON.stringify(folders));
  } catch {}
}

/** The folder picked for an agent; the fallback for one that has none yet. */
export function folderFor(
  folders: Record<string, string>,
  agentId: string,
  fallback: string,
): string {
  return folders[agentId] ?? fallback;
}

/**
 * The folder a resume sends: the session's own, since the spec says a loaded session's cwd must
 * match its creation cwd, else the one picked for the agent that owns it. Reads only, so
 * resuming never changes any agent's selected folder.
 */
export function resumeFolder(
  session: { cwd?: string; agentId: string },
  folders: Record<string, string>,
  fallback: string,
): string {
  return session.cwd ?? folderFor(folders, session.agentId, fallback);
}

export function readRecent(store: Store | null = defaultStore()): string[] {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(RECENT_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is string => typeof p === "string" && p.startsWith("/"))
      .slice(0, MAX_RECENT_FOLDERS);
  } catch {
    return [];
  }
}

export function storeRecent(recent: string[], store: Store | null = defaultStore()): void {
  try {
    store?.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {}
}
