import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SessionInfo, SessionUpdate } from "@agentclientprotocol/sdk";
import { APPROVAL_MESSAGE_PREFIX, toolKind, toolTitle } from "./protocol.ts";

// Where the agy CLI keeps its conversations
const APP_DATA_DIR = join(homedir(), ".gemini", "antigravity-cli");

// agy's title for a conversation it hasn't named yet
const PLACEHOLDER_TITLE = "Starting A New Chat";

const TITLE_LENGTH = 80;

/** One step of `brain/<id>/.system_generated/logs/transcript.jsonl`. */
export interface TranscriptRecord {
  step_index: number;
  source: string;
  type: string;
  status?: string;
  created_at?: string;
  content?: string;
  thinking?: string;
  // Each argument value is itself JSON-encoded
  tool_calls?: { name: string; args?: Record<string, string> }[];
}

/** The columns the bridge reads from `conversation_summaries.db`. */
export interface SummaryRow {
  conversation_id: string;
  title: string;
  preview: string;
  last_modified_time: string;
}

export function transcriptPath(conversationId: string): string {
  return join(
    APP_DATA_DIR,
    "brain",
    conversationId,
    ".system_generated",
    "logs",
    "transcript.jsonl",
  );
}

export function parseTranscript(text: string): TranscriptRecord[] {
  return text.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line) as TranscriptRecord];
    } catch {
      return [];
    }
  });
}

export function readTranscript(conversationId: string): TranscriptRecord[] | undefined {
  const path = transcriptPath(conversationId);
  if (!existsSync(path)) return undefined;
  return parseTranscript(readFileSync(path, "utf8"));
}

/** The text the user typed, without the metadata agy wraps around it. */
export function userRequest(record: TranscriptRecord): string | undefined {
  if (record.type !== "USER_INPUT" || record.source !== "USER_EXPLICIT") return undefined;
  const content = record.content ?? "";
  const match = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/.exec(content);
  return match ? match[1] : content;
}

// The bridge's own "retry the denied actions" turns aren't something the user typed
function isUserMessage(text: string): boolean {
  return !text.startsWith(APPROVAL_MESSAGE_PREFIX);
}

function decodeArgs(args: Record<string, string> | undefined): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args ?? {}).map(([key, value]) => {
      try {
        return [key, JSON.parse(value)];
      } catch {
        return [key, value];
      }
    }),
  );
}

// Tool results start with "Created At:" / "Completed At:" lines before the output
function toolOutput(content: string): string {
  return content
    .replace(/^(Created At|Completed At):.*\n/gm, "")
    .replaceAll("\r\n", "\n")
    .trim();
}

/**
 * Replays a transcript as the session/update notifications a live session would have sent,
 * for session/load. Tool calls that never got a result (denied or interrupted) end as failed.
 */
export function transcriptToSessionUpdates(
  conversationId: string,
  records: TranscriptRecord[],
): SessionUpdate[] {
  const updates: SessionUpdate[] = [];
  let pending: string[] = [];

  const failPending = () => {
    for (const toolCallId of pending) {
      updates.push({
        sessionUpdate: "tool_call_update",
        toolCallId,
        status: "failed",
        content: [
          {
            type: "content",
            content: { type: "text", text: "No result (denied or interrupted)" },
          },
        ],
      });
    }
    pending = [];
  };

  for (const record of records) {
    switch (record.type) {
      case "USER_INPUT": {
        const text = userRequest(record);
        if (text === undefined) break;
        // A new turn, the bridge's retry included, means earlier calls got no result
        failPending();
        if (!isUserMessage(text)) break;
        updates.push({ sessionUpdate: "user_message_chunk", content: { type: "text", text } });
        break;
      }
      case "PLANNER_RESPONSE": {
        if (record.thinking) {
          updates.push({
            sessionUpdate: "agent_thought_chunk",
            content: { type: "text", text: record.thinking },
          });
        }
        if (record.content) {
          updates.push({
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: record.content },
          });
        }
        record.tool_calls?.forEach((call, i) => {
          const tool = { name: call.name, parameters: decodeArgs(call.args) };
          const toolCallId = `${conversationId}:${record.step_index}:${i}`;
          pending.push(toolCallId);
          updates.push({
            sessionUpdate: "tool_call",
            toolCallId,
            title: toolTitle(tool),
            kind: toolKind(tool),
            status: "in_progress",
            rawInput: tool.parameters,
          });
        });
        break;
      }
      case "GENERIC": {
        const toolCallId = pending.shift();
        if (!toolCallId) break;
        const output = toolOutput(record.content ?? "");
        updates.push({
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "completed",
          content: output
            ? [{ type: "content", content: { type: "text", text: output } }]
            : undefined,
        });
        break;
      }
    }
  }
  failPending();
  return updates;
}

/** The first thing the user asked, for conversations agy hasn't titled. */
export function firstUserRequest(records: TranscriptRecord[]): string | undefined {
  for (const record of records) {
    const text = userRequest(record)?.trim();
    if (text && isUserMessage(text)) return text;
  }
  return undefined;
}

function shorten(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 3)}...` : line;
}

/**
 * Maps a summary row to the session/list entry, or undefined for conversations the user
 * never sent a message in (agy creates one each time the bridge starts a session).
 */
export function summaryToSessionInfo(
  row: SummaryRow,
  records: TranscriptRecord[] | undefined,
  cwd: string,
): SessionInfo | undefined {
  const first = records && firstUserRequest(records);
  if (!first) return undefined;
  const named = [row.title, row.preview].find((t) => t && t !== PLACEHOLDER_TITLE);
  // agy stores year 0001 when it doesn't know, which Date would read as 2001
  const updated = row.last_modified_time.startsWith("0001-")
    ? undefined
    : new Date(row.last_modified_time);
  return {
    sessionId: row.conversation_id,
    cwd,
    title: shorten(named ?? first),
    updatedAt: updated && !Number.isNaN(updated.getTime()) ? updated.toISOString() : undefined,
  };
}

/** The workspace's top-level conversations, most recent first. */
export async function listConversations(workspace: string): Promise<SessionInfo[]> {
  const path = join(APP_DATA_DIR, "conversation_summaries.db");
  if (!existsSync(path)) return [];
  // Loaded lazily: node:sqlite prints an experimental warning on import
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db
      .prepare(
        `SELECT conversation_id, title, preview, last_modified_time
         FROM conversation_summaries
         WHERE workspace_uris LIKE ? AND nesting_depth = 0 AND parent_conversation_id = ''
         ORDER BY last_modified_time DESC`,
      )
      .all(`%${JSON.stringify(`file://${workspace}`)}%`) as unknown as SummaryRow[];
    return rows.flatMap((row) => {
      const info = summaryToSessionInfo(row, readTranscript(row.conversation_id), workspace);
      return info ? [info] : [];
    });
  } finally {
    db.close();
  }
}
