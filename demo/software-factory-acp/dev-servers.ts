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
  /** The HTTP status the URL answers with, redirects not followed; undefined when it doesn't */
  status(url: string): Promise<number | undefined>;
  /**
   * Waits for the URL to answer. A dev server compiles a route on its first request, which can
   * take far longer than a request should: "slow" means something listens but never answered in
   * time, "down" that nothing listens at all.
   */
  waitFor(url: string): Promise<Probe>;
  /** Waits until the dev servers have picked up the latest changes; the generated files dirty now */
  settle(): Promise<string[]>;
  /**
   * Waits until Strapi serves a content API path (`/api/<slug>`): 200 or 404 (no entry yet),
   * never 403, which is a content type Strapi hasn't loaded or opened to the public yet.
   */
  strapiServes(apiPath: string): Promise<boolean>;
}

export const GENERATED_TYPES_DIR = "strapi/types/generated";

export type Probe = "answers" | "down" | "slow";

export interface DevServerOptions {
  next?: string;
  strapi?: string;
  /** waitFor: how long a listening server gets to answer, all attempts together */
  answerMs?: number;
  /** waitFor: how long a refused connection is retried, for a server still starting */
  startMs?: number;
  /** waitFor: one attempt's limit */
  attemptMs?: number;
  /** How long the generated files must stay unchanged */
  quietMs?: number;
  /** Give up waiting after this long, and go on */
  timeoutMs?: number;
  pollMs?: number;
}

export async function reachable(url: string, timeoutMs = 5000): Promise<boolean> {
  return (await probe(url, timeoutMs)) === "answers";
}

/** One request: it answered (any status), timed out ("slow"), or could not connect ("down"). */
export async function probe(url: string, timeoutMs: number): Promise<Probe> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    return "answers";
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return name === "TimeoutError" || name === "AbortError" ? "slow" : "down";
  }
}

/** Retries `url` until it answers: a refusal for up to `startMs`, a slow server up to `answerMs`. */
export async function waitFor(
  url: string,
  opts: { answerMs: number; startMs: number; attemptMs: number },
): Promise<Probe> {
  const started = Date.now();
  let listening = false;
  for (;;) {
    const left = started + opts.answerMs - Date.now();
    if (left <= 0) return listening ? "slow" : "down";
    const result = await probe(url, Math.min(opts.attemptMs, left));
    if (result === "answers") return "answers";
    if (result === "slow") listening = true;
    else if (!listening && Date.now() - started >= opts.startMs) return "down";
    else await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** The HTTP status `url` answers with, or undefined when it doesn't answer in time. */
export async function statusOf(url: string, timeoutMs: number): Promise<number | undefined> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    await res.body?.cancel();
    return res.status;
  } catch {
    return undefined;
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
  const waits = {
    answerMs: options.answerMs ?? 180_000,
    startMs: options.startMs ?? 15_000,
    attemptMs: options.attemptMs ?? 20_000,
  };
  const generated = join(workspace, GENERATED_TYPES_DIR);
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  return {
    next,
    strapi,
    reachable: (url) => reachable(url),
    status: (url) => statusOf(url, waits.attemptMs),
    waitFor: (url) => waitFor(url, waits),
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
    async strapiServes(apiPath) {
      const url = `${strapi}/${apiPath.replace(/^\/+/, "")}`;
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const status = await statusOf(url, Math.min(waits.attemptMs, deadline - Date.now()));
        if (status === 200 || status === 404) return true;
        await pause(pollMs);
      }
      return false;
    },
  };
}
