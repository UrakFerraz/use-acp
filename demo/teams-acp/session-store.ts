import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionInfo, SessionUpdate } from "@agentclientprotocol/sdk";
import {
  type BaseMessage,
  mapChatMessagesToStoredMessages,
  mapStoredMessagesToChatMessages,
  type StoredMessage,
} from "@langchain/core/messages";
import {
  appendEventTo,
  type BaseSessionRecord,
  listRecordsIn,
  parseEvents,
  readEventsFrom,
  readRecordFrom,
  sessionDirIn,
  sessionsRoot,
  sessionTitle,
  sessionInfo as sharedSessionInfo,
  writeRecordTo,
} from "../lib/session-log.ts";

/**
 * A team session on disk. A bridge that starts a fresh process per WebSocket (stdio-to-ws, or the hub for a socket that names no client) loses its memory with the socket, so without this
 * a reload loses the conversation, and the client has nothing to resume.
 *
 * Everything the server sends is appended to an event log, and replaying that log restores
 * both the supervisor's chat and the teammates panel, since both are built from those same
 * updates. The event-log mechanics (jsonl append/read, record read/write, listing) live in
 * ../lib/session-log.ts, shared with demo/software-factory-acp; only the langchain messages
 * file below is specific to teams.
 */
export interface SessionRecord extends BaseSessionRecord {
  teamId: string;
}

const MESSAGES_FILE = "messages.json";
const SESSIONS_SUBDIR = ".teams";

export function sessionsDir(workspace: string): string {
  return sessionsRoot(workspace, SESSIONS_SUBDIR);
}

export function sessionDir(workspace: string, sessionId: string): string {
  return sessionDirIn(sessionsDir(workspace), sessionId);
}

export { parseEvents, sessionTitle };

export function toStoredMessages(messages: BaseMessage[]): StoredMessage[] {
  return mapChatMessagesToStoredMessages(messages);
}

export function fromStoredMessages(stored: StoredMessage[]): BaseMessage[] {
  return mapStoredMessagesToChatMessages(stored);
}

export function sessionInfo(record: SessionRecord, cwd: string): SessionInfo {
  return sharedSessionInfo(record, cwd, "Untitled team session");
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
    const record = readRecordFrom<SessionRecord>(dir);
    return record ? new SessionStore(dir, record) : undefined;
  }

  saveRecord(changes: Partial<SessionRecord> = {}): void {
    this.record = { ...this.record, ...changes, updatedAt: new Date().toISOString() };
    writeRecordTo(this.dir, this.record);
  }

  appendEvent(update: SessionUpdate): void {
    appendEventTo(this.dir, update);
  }

  events(): SessionUpdate[] {
    return readEventsFrom(this.dir);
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

/**
 * Every stored session under `stateRoot`, most recently used first. With `folder`, only those that
 * worked in that folder: each folder sees its own sessions, not the whole store.
 */
export function listSessionRecords(stateRoot: string, folder?: string): SessionRecord[] {
  return listRecordsIn<SessionRecord>(sessionsDir(stateRoot), folder);
}
