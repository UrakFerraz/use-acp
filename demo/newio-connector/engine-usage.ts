import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Usage } from "@agentclientprotocol/sdk";
import type { AgentType } from "../../backend/src/newio/contract.ts";

/**
 * A turn's whole usage, from the agent's own record of it.
 *
 * codex-acp and OpenCode put only the turn's last model call on the prompt response, so a turn
 * that took five calls reports a fifth of what it used (backend/migrations/012). Both keep an
 * exact record on disk: Codex a running counter in the session's rollout file, OpenCode one
 * message per model step in its session database. Reading it at the end of a turn gives what the
 * turn really used, the number of model calls, and the model that answered.
 *
 * These are the agents' private formats and can change under us. Every reader checks that what
 * it found ends in the very call the agent just reported, and returns null on anything it does
 * not recognise; the caller then keeps the reported figure, marked as the last call only.
 */
export interface EngineUsage {
  /** The whole turn, in ACP's convention: input apart from the cache */
  usage: Usage;
  modelCalls: number;
  /** The model that answered, as the agent names it; null when its record does not say */
  modelExact: string | null;
}

export interface TurnWindow {
  /** The ACP session id, which is also the agent's own id for the session */
  sessionId: string;
  startedAt: number;
  endedAt: number;
  /** The environment the agent runs in, which says where it keeps its records */
  env: Record<string, string | undefined>;
  /** What the agent reported for the turn: its last model call */
  reported: Usage;
}

/** How far a record's clock may be from ours at either end of a turn */
const SLACK_MS = 1500;

const home = (env: TurnWindow["env"]) => env.HOME || os.homedir();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const count = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;

// --- Codex --------------------------------------------------------------------------------------

/** Where a session's rollout file is, once found: it never moves */
const rollouts = new Map<string, string>();

/** `<CODEX_HOME>/sessions/<year>/<month>/<day>/rollout-<time>-<session id>.jsonl` */
async function findRollout(root: string, sessionId: string): Promise<string | null> {
  const known = rollouts.get(`${root}\0${sessionId}`);
  if (known) return known;
  const walk = async (dir: string, depth: number): Promise<string | null> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".jsonl") && entry.name.includes(sessionId)) {
        return path.join(dir, entry.name);
      }
    }
    if (depth === 0) return null;
    // Newest first: the session being asked about is almost always a recent one
    for (const entry of entries.filter((e) => e.isDirectory()).reverse()) {
      const found = await walk(path.join(dir, entry.name), depth - 1);
      if (found) return found;
    }
    return null;
  };
  const found = await walk(path.join(root, "sessions"), 3);
  if (found) rollouts.set(`${root}\0${sessionId}`, found);
  return found;
}

type CodexCounts = Record<string, unknown>;

/**
 * Codex writes a `token_count` event after each model call, with the session's running total and
 * that call's own usage, between the turn's `task_started` and `task_complete`. A turn's usage is
 * the running total at its last call minus the total before its `task_started`.
 */
export async function codexTurnUsage(window: TurnWindow): Promise<EngineUsage | null> {
  const root = window.env.CODEX_HOME || path.join(home(window.env), ".codex");
  const file = await findRollout(root, window.sessionId);
  if (!file) return null;

  let total: CodexCounts = {};
  // The model in force, from the latest `turn_context`: it is written once per turn
  let model: string | null = null;
  let turn: {
    before: CodexCounts;
    end: CodexCounts | null;
    last: CodexCounts;
    calls: number;
    model: string | null;
  } | null = null;
  let open = false;
  for (const line of (await readFile(file, "utf8")).split("\n")) {
    if (!/"(token_count|task_started|task_complete|turn_context)"/.test(line)) continue;
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(row) || !isRecord(row.payload)) continue;
    const at = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : Number.NaN;
    const payload = row.payload;
    if (row.type === "turn_context") {
      if (typeof payload.model === "string") model = payload.model;
      continue;
    }
    if (payload.type === "task_started") {
      // The last task to start inside the turn's window is the turn's own
      open = at >= window.startedAt - SLACK_MS && at <= window.endedAt + SLACK_MS;
      if (open) turn = { before: total, end: null, last: {}, calls: 0, model: null };
    } else if (payload.type === "task_complete") {
      open = false;
    } else if (payload.type === "token_count" && isRecord(payload.info)) {
      const info = payload.info;
      if (!isRecord(info.total_token_usage)) continue;
      total = info.total_token_usage;
      if (open && turn) {
        turn.end = total;
        turn.last = isRecord(info.last_token_usage) ? info.last_token_usage : {};
        turn.calls += 1;
        turn.model = model;
      }
    }
  }
  if (!turn?.end) return null;
  // Not the call the agent just reported: the record is behind, or this is another turn
  if (count(turn.last.total_tokens) !== window.reported.totalTokens) return null;

  const { before, end } = turn;
  const grew = (key: string) => Math.max(0, count(end[key]) - count(before[key]));
  // Codex counts cached input inside input, and reasoning inside output: codex-acp reports the
  // first apart and the second as it is, so the same is done here
  const cached = grew("cached_input_tokens");
  return {
    usage: {
      inputTokens: Math.max(0, grew("input_tokens") - cached),
      outputTokens: grew("output_tokens"),
      thoughtTokens: grew("reasoning_output_tokens"),
      cachedReadTokens: cached,
      totalTokens: grew("total_tokens"),
    },
    modelCalls: turn.calls,
    modelExact: turn.model,
  };
}

// --- OpenCode -----------------------------------------------------------------------------------

interface MessageRow {
  id: string;
  time_created: number;
  data: string;
}

/**
 * OpenCode stores one assistant message per model step, each with its tokens, under the user
 * message that started the turn (`parentID`). A turn's usage is the sum of those messages.
 */
export async function opencodeTurnUsage(window: TurnWindow): Promise<EngineUsage | null> {
  const data = window.env.XDG_DATA_HOME || path.join(home(window.env), ".local", "share");
  const file = path.join(data, "opencode", "opencode.db");
  // Built in from Node 22.5; a Node without it leaves the reported figure as it is
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  let rows: MessageRow[];
  try {
    rows = db
      .prepare(
        `SELECT id, time_created, data FROM message
          WHERE session_id = ? AND time_created >= ? ORDER BY time_created, id`,
      )
      .all(window.sessionId, window.startedAt - SLACK_MS) as unknown as MessageRow[];
  } finally {
    db.close();
  }

  const messages = rows.flatMap((row) => {
    try {
      const message: unknown = JSON.parse(row.data);
      return isRecord(message) ? [{ id: row.id, at: row.time_created, message }] : [];
    } catch {
      return [];
    }
  });
  // The last prompt to arrive inside the turn's window is the turn's own
  const prompt = messages
    .filter((m) => m.message.role === "user" && m.at <= window.endedAt + SLACK_MS)
    .at(-1);
  if (!prompt) return null;
  const steps = messages.flatMap((m) =>
    m.message.role === "assistant" && m.message.parentID === prompt.id && isRecord(m.message.tokens)
      ? [
          {
            tokens: m.message.tokens,
            providerID: m.message.providerID,
            modelID: m.message.modelID,
          },
        ]
      : [],
  );
  const last = steps.at(-1);
  if (!last) return null;
  // Not the step the agent just reported: the record is behind, or this is another turn
  if (
    count(last.tokens.input) !== window.reported.inputTokens ||
    count(last.tokens.output) !== window.reported.outputTokens
  ) {
    return null;
  }

  const usage = { input: 0, output: 0, thought: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  for (const { tokens } of steps) {
    const cache = isRecord(tokens.cache) ? tokens.cache : {};
    const step = {
      input: count(tokens.input),
      output: count(tokens.output),
      thought: count(tokens.reasoning),
      cacheRead: count(cache.read),
      cacheWrite: count(cache.write),
    };
    usage.input += step.input;
    usage.output += step.output;
    usage.thought += step.thought;
    usage.cacheRead += step.cacheRead;
    usage.cacheWrite += step.cacheWrite;
    usage.total +=
      typeof tokens.total === "number"
        ? count(tokens.total)
        : step.input + step.output + step.thought + step.cacheRead + step.cacheWrite;
  }
  const provider = typeof last.providerID === "string" ? last.providerID : null;
  const model = typeof last.modelID === "string" ? last.modelID : null;
  return {
    usage: {
      inputTokens: usage.input,
      outputTokens: usage.output,
      thoughtTokens: usage.thought,
      cachedReadTokens: usage.cacheRead,
      cachedWriteTokens: usage.cacheWrite,
      totalTokens: usage.total,
    },
    modelCalls: steps.length,
    modelExact: model ? (provider ? `${provider}/${model}` : model) : null,
  };
}

// --- Whichever the agent is -----------------------------------------------------------------------

const READERS: Partial<Record<AgentType, (window: TurnWindow) => Promise<EngineUsage | null>>> = {
  codex: codexTurnUsage,
  opencode: opencodeTurnUsage,
};

/** How long to give an agent to finish writing its record before the one retry */
const RETRY_MS = 250;

/**
 * The whole turn from the agent's own record, or null when its type keeps none we read, the
 * record cannot be read, or it does not end in the call the agent reported.
 */
export async function wholeTurnUsage(
  type: AgentType | undefined,
  window: TurnWindow,
): Promise<EngineUsage | null> {
  const read = type ? READERS[type] : undefined;
  if (!read) return null;
  for (const wait of [0, RETRY_MS]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      const found = await read(window);
      if (found) return found;
    } catch {
      // Unreadable or in a shape we do not know: the reported figure stands
      return null;
    }
  }
  return null;
}
