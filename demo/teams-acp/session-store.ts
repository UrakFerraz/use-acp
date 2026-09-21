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
import {
  type BaseMessage,
  mapChatMessagesToStoredMessages,
  mapStoredMessagesToChatMessages,
  type StoredMessage,
} from "@langchain/core/messages";
import { TIMING_META_KEY } from "../lib/timing-meta.ts";

/**
 * A team session on disk. stdio-to-ws starts a fresh process per WebSocket, so without this
 * a reload loses the conversation, and the client has nothing to resume.
 *
 * Everything the server sends is appended to an event log, and replaying that log restores
 * both the supervisor's chat and the teammates panel, since both are built from those same
 * updates.
 */
export interface SessionRecord {
  id: string;
  teamId: string;
  /**
   * The folder the team works in, which is the `cwd` the client picked. The session's own files
   * live under the launch workspace's `.teams/`, so this need not be where they are stored. A
   * record from before that split has the launch workspace here, which is where it worked.
   */
  workspace: string;
  createdAt: string;
  updatedAt: string;
  title?: string;
}

const RECORD_FILE = "session.json";
const EVENTS_FILE = "events.jsonl";
const MESSAGES_FILE = "messages.json";
const TITLE_LENGTH = 80;

export function sessionsDir(workspace: string): string {
  return join(workspace, ".teams");
}

export function sessionDir(workspace: string, sessionId: string): string {
  return join(sessionsDir(workspace), sessionId);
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

export function toStoredMessages(messages: BaseMessage[]): StoredMessage[] {
  return mapChatMessagesToStoredMessages(messages);
}

export function fromStoredMessages(stored: StoredMessage[]): BaseMessage[] {
  return mapStoredMessagesToChatMessages(stored);
}

export function sessionInfo(record: SessionRecord, cwd: string): SessionInfo {
  return {
    sessionId: record.id,
    cwd,
    title: record.title || "Untitled team session",
    updatedAt: record.updatedAt,
  };
}

/** Reads and writes one session's directory. */
export class SessionStore {
  readonly dir: string;
  record: SessionRecord;

  constructor(dir: string, record: SessionRecord) {
    this.dir = dir;
    this.record = record;
  }

  /**
   * `stateRoot` is where the session's files live; `folder` is where its team works, and defaults
   * to the same place.
   */
  static create(stateRoot: string, id: string, teamId: string, folder = stateRoot): SessionStore {
    const dir = sessionDir(stateRoot, id);
    mkdirSync(dir, { recursive: true });
    const now = new Date().toISOString();
    const store = new SessionStore(dir, {
      id,
      teamId,
      workspace: folder,
      createdAt: now,
      updatedAt: now,
    });
    store.saveRecord();
    return store;
  }

  static open(workspace: string, id: string): SessionStore | undefined {
    const dir = sessionDir(workspace, id);
    const record = readRecord(dir);
    return record ? new SessionStore(dir, record) : undefined;
  }

  saveRecord(changes: Partial<SessionRecord> = {}): void {
    this.record = { ...this.record, ...changes, updatedAt: new Date().toISOString() };
    writeFileSync(join(this.dir, RECORD_FILE), `${JSON.stringify(this.record, null, 2)}\n`);
  }

  /**
   * Appends one update, with the time it was recorded.
   *
   * The stamp goes in `_meta` on a copy, not on the object being sent: a stored session had
   * no timestamps at all, so it could never be replayed as a timeline. `_meta` keeps the line
   * a valid SessionUpdate, so older files and newer ones parse the same way.
   */
  appendEvent(update: SessionUpdate): void {
    try {
      const stamped = {
        ...update,
        _meta: { ...update._meta, [TIMING_META_KEY]: { at: Date.now() } },
      };
      appendFileSync(join(this.dir, EVENTS_FILE), `${JSON.stringify(stamped)}\n`);
    } catch (error) {
      // History is worth less than the session: never fail a turn over it
      console.error(`[teams-acp] could not record an update: ${String(error)}`);
    }
  }

  events(): SessionUpdate[] {
    const path = join(this.dir, EVENTS_FILE);
    return existsSync(path) ? parseEvents(readFileSync(path, "utf8")) : [];
  }

  saveMessages(messages: BaseMessage[]): void {
    writeFileSync(
      join(this.dir, MESSAGES_FILE),
      `${JSON.stringify(toStoredMessages(messages), null, 2)}\n`,
    );
  }

  messages(): BaseMessage[] {
    const path = join(this.dir, MESSAGES_FILE);
    if (!existsSync(path)) return [];
    try {
      return fromStoredMessages(JSON.parse(readFileSync(path, "utf8")) as StoredMessage[]);
    } catch {
      // A corrupt file costs the supervisor its context, not the whole session
      return [];
    }
  }
}

function readRecord(dir: string): SessionRecord | undefined {
  try {
    const record = JSON.parse(readFileSync(join(dir, RECORD_FILE), "utf8")) as SessionRecord;
    return typeof record?.id === "string" ? record : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Every stored session under `stateRoot`, most recently used first. With `folder`, only those that
 * worked in that folder: each folder sees its own sessions, not the whole store.
 */
export function listSessionRecords(stateRoot: string, folder?: string): SessionRecord[] {
  const root = sessionsDir(stateRoot);
  if (!existsSync(root)) return [];
  const records = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => readRecord(join(root, entry.name)) ?? [])
    .filter((record) => folder === undefined || resolve(record.workspace) === resolve(folder));
  return records.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}
