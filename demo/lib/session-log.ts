import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { SessionInfo, SessionUpdate } from "@agentclientprotocol/sdk";
import { TIMING_META_KEY } from "./timing-meta.ts";

/**
 * The directory-parameterized half of a session's on-disk event log, shared by every ACP bridge
 * that persists sessions (demo/teams-acp and demo/software-factory-acp so far). Node-safe on
 * purpose (no `src/` imports): both bridges run under Node's type stripping, same constraint as
 * timing-meta.ts.
 *
 * A caller-specific record shape (teams-acp's SessionRecord with a teamId, the factory's with an
 * adwId/configId) is layered on top by the caller; this module only knows the fields every
 * session record shares.
 */
export interface BaseSessionRecord {
  id: string;
  /** The folder the session works in */
  workspace: string;
  createdAt: string;
  updatedAt: string;
  title?: string;
}

const RECORD_FILE = "session.json";
const EVENTS_FILE = "events.jsonl";
const TITLE_LENGTH = 80;

/** Where every session under `sub` (e.g. ".teams", ".factory/acp-sessions") is stored. */
export function sessionsRoot(workspace: string, sub: string): string {
  return join(workspace, sub);
}

/** One session's own directory. */
export function sessionDirIn(root: string, sessionId: string): string {
  return join(root, sessionId);
}

/** A session's name in the client's list: the first thing the user asked for. */
export function sessionTitle(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return "";
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 3)}...` : line;
}

/** Tolerates a half-written last line, which is what a killed process leaves behind. */
export function parseEvents(text: string): SessionUpdate[] {
  return text.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line) as SessionUpdate];
    } catch {
      return [];
    }
  });
}

export function sessionInfo(
  record: BaseSessionRecord,
  cwd: string,
  fallbackTitle: string,
): SessionInfo {
  return {
    sessionId: record.id,
    cwd,
    title: record.title || fallbackTitle,
    updatedAt: record.updatedAt,
  };
}

/**
 * Appends one update, with the time it was recorded.
 *
 * The stamp goes in `_meta` on a copy, not on the object being sent: a stored session had no
 * timestamps at all, so it could never be replayed as a timeline. `_meta` keeps the line a valid
 * SessionUpdate, so older files and newer ones parse the same way.
 */
export function appendEventTo(dir: string, update: SessionUpdate): void {
  try {
    mkdirSync(dir, { recursive: true });
    // Stamp when it was recorded, keeping any timing the update already carries (a stage's
    // durationMs): replacing it made every reloaded session lose its real durations.
    const timing = update._meta?.[TIMING_META_KEY];
    const stamped = {
      ...update,
      _meta: {
        ...update._meta,
        [TIMING_META_KEY]: {
          ...(timing && typeof timing === "object" ? timing : {}),
          at: Date.now(),
        },
      },
    };
    appendFileSync(join(dir, EVENTS_FILE), `${JSON.stringify(stamped)}\n`);
  } catch (error) {
    // History is worth less than the session: never fail a turn over it
    console.error(`[session-log] could not record an update: ${String(error)}`);
  }
}

export function readEventsFrom(dir: string): SessionUpdate[] {
  const path = join(dir, EVENTS_FILE);
  return existsSync(path) ? parseEvents(readFileSync(path, "utf8")) : [];
}

export function readRecordFrom<T extends BaseSessionRecord>(dir: string): T | undefined {
  try {
    const record = JSON.parse(readFileSync(join(dir, RECORD_FILE), "utf8")) as T;
    return typeof record?.id === "string" ? record : undefined;
  } catch {
    return undefined;
  }
}

export function writeRecordTo<T extends BaseSessionRecord>(dir: string, record: T): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, RECORD_FILE), `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * Every stored session under `root`, most recently used first. With `folder`, only those that
 * worked in that folder: each folder sees its own sessions, not the whole store.
 */
export function listRecordsIn<T extends BaseSessionRecord>(root: string, folder?: string): T[] {
  if (!existsSync(root)) return [];
  const records = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => readRecordFrom<T>(join(root, entry.name)) ?? [])
    .filter((record) => folder === undefined || resolve(record.workspace) === resolve(folder));
  return records.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}
