import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { GitLike } from "./permissions.ts";

/**
 * The workspace's running dev servers, as the design-system ADWs see them (launchpad: Next on
 * :3000, Strapi on :1337). The factory never starts or stops them: the engineer runs `yarn dev`,
 * and a run that needs them stops early, saying so, when they don't answer.
 *
 * Strapi in development rewrites `strapi/types/generated/` whenever a schema or component JSON
 * changes, a few seconds after the write. `settle()` waits for that to finish, so the rewrite
 * lands before the next agent starts (a read-only agent would otherwise be blamed for it), and
 * reports the files it touched so the run can commit them with the work that caused them.
 */
export interface DevServers {
  /** Base URL of the site QA opens */
  next: string;
  /** Base URL of the CMS */
  strapi: string;
  /** Whether the URL answers at all (any HTTP status) */
  reachable(url: string): Promise<boolean>;
  /** Waits until the dev servers have picked up the latest changes; the generated files dirty now */
  settle(): Promise<string[]>;
}

export const GENERATED_TYPES_DIR = "strapi/types/generated";

export interface DevServerOptions {
  next?: string;
  strapi?: string;
  /** How long the generated files must stay unchanged */
  quietMs?: number;
  /** Give up waiting after this long, and go on */
  timeoutMs?: number;
  pollMs?: number;
}

export async function reachable(url: string, timeoutMs = 5000): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

/** Newest modification time among the files under `dir`, or 0 when there are none. */
function newestMtime(dir: string): number {
  let newest = 0;
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    try {
      newest = Math.max(newest, entry.isDirectory() ? newestMtime(path) : statSync(path).mtimeMs);
    } catch {
      // removed while we looked
    }
  }
  return newest;
}

/** Paths under `dir` that git sees as changed or new. */
export async function dirtyUnder(git: GitLike, dir: string): Promise<string[]> {
  const status = await git.run(["status", "--porcelain", "--untracked-files=all", "--", dir]);
  return status.stdout
    .split("\n")
    .filter((line) => line.length > 3)
    .map((line) => line.slice(3).trim())
    .map((path) => (path.includes(" -> ") ? (path.split(" -> ")[1] ?? path) : path));
}

export function devServers(
  workspace: string,
  git: GitLike,
  options: DevServerOptions = {},
): DevServers {
  const next = (options.next ?? process.env.LAUNCHPAD_NEXT_URL ?? "http://localhost:3000").replace(
    /\/+$/,
    "",
  );
  const strapi = (
    options.strapi ??
    process.env.LAUNCHPAD_STRAPI_URL ??
    "http://localhost:1337"
  ).replace(/\/+$/, "");
  const quietMs = options.quietMs ?? 3000;
  const timeoutMs = options.timeoutMs ?? 120_000;
  const pollMs = options.pollMs ?? 500;
  const generated = join(workspace, GENERATED_TYPES_DIR);
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  return {
    next,
    strapi,
    reachable: (url) => reachable(url),
    async settle() {
      const deadline = Date.now() + timeoutMs;
      // Strapi reloads a moment after a write: give it that moment before judging it quiet
      await pause(Math.min(quietMs, 1500));
      while (Date.now() < deadline) {
        const sinceChange = Date.now() - newestMtime(generated);
        // Quiet and answering is settled. Strapi not answering (not running, or mid-restart)
        // counts as settled only after a longer quiet, so a restart in progress is waited out.
        if (
          sinceChange >= quietMs &&
          (sinceChange >= quietMs * 4 || (await reachable(`${strapi}/_health`, 2000)))
        ) {
          break;
        }
        await pause(pollMs);
      }
      return dirtyUnder(git, GENERATED_TYPES_DIR);
    },
  };
}
