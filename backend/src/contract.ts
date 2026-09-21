/**
 * The shapes GET /api/observability/* returns. This file imports nothing on purpose: the demo
 * imports these types straight from here, so client and server cannot drift, and the import is
 * erased at build time so it drags no server code into the browser.
 *
 * Reads are camelCase views; writes (POST /events) are snake_case rows in the table's own shape.
 */

export type GroupBy = "agent" | "model" | "session";

export interface TokenTotals {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
  totalTokens: number;
}

/** Per-row tokens: null when the agent reported none, which is not the same as zero. */
export interface TokenColumns {
  inputTokens: number | null;
  outputTokens: number | null;
  thoughtTokens: number | null;
  cachedReadTokens: number | null;
  cachedWriteTokens: number | null;
  totalTokens: number | null;
}

export interface LatencyRollup {
  /** Turns that finished with a duration */
  turns: number;
  medianMs: number | null;
  slowestMs: number | null;
  medianFirstChunkMs: number | null;
  toolCalls: number;
  errors: number;
}

export interface Cost {
  amount: number;
  currency: string;
}

/** One row per agent, model or session, over `turn` rows only. */
export interface SummaryGroup extends TokenTotals {
  /** agent id, model, or session id. Null groups the turns whose agent exposed no model. */
  key: string | null;
  label: string | null;
  turns: number;
  /** Turns whose agent reported tokens at all */
  reportingTurns: number;
  toolCalls: number;
  errors: number;
  medianMs: number | null;
  p95Ms: number | null;
  slowestMs: number | null;
  medianFirstChunkMs: number | null;
  firstAt: string;
  lastAt: string;
  /** Sessions' latest cost, summed per currency: USD and EUR are never added together */
  costsByCurrency: Record<string, number>;
}

export interface SummaryResponse {
  groupBy: GroupBy;
  groups: SummaryGroup[];
}

/** One session's totals, shaped for the dashboard's session table. */
export interface SessionRollup extends TokenTotals {
  sessionId: string;
  agentId: string;
  agentName: string | null;
  /** The model of the session's most recent record */
  model: string | null;
  firstAt: string;
  lastAt: string;
  turnsCount: number;
  reportingTurns: number;
  contextUsed: number | null;
  contextSize: number | null;
  cost: Cost | null;
  hasUsage: boolean;
  latency: LatencyRollup;
}

export interface SessionsResponse {
  sessions: SessionRollup[];
}

export interface TeammateView extends TokenColumns {
  id: string;
  agentId: string;
  agentName: string | null;
  model: string | null;
  attributes: Record<string, unknown>;
}

export interface TurnView extends TokenColumns {
  id: string;
  sessionId: string;
  agentId: string;
  agentName: string | null;
  model: string | null;
  occurredAt: string;
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  firstChunkMs: number | null;
  toolCalls: number | null;
  stopReason: string | null;
  error: string | null;
  interrupted: boolean;
  attributes: Record<string, unknown>;
  /** An Agents Teams turn's members. Already counted in this turn's own tokens. */
  teammates: TeammateView[];
}

export interface TurnsResponse {
  turns: TurnView[];
  /** Pass as `before` for the next page; null on the last one */
  nextCursor: string | null;
}

export interface FiltersResponse {
  agents: Array<{ id: string; name: string | null }>;
  models: string[];
}

// ---------------------------------------------------------------------------
// Folders (GET /api/fs/*), for the demo's workspace picker
// ---------------------------------------------------------------------------

export interface ResolvedFolder {
  /** Canonical (symlinks resolved) when the folder exists, else the normalised absolute path */
  path: string;
  exists: boolean;
  isDirectory: boolean;
  /** Can be listed and entered by the user running the server, and so by the agents */
  readable: boolean;
}

export interface ResolveFolderResponse extends ResolvedFolder {
  /** The home directory `~` expands to, for showing paths the short way */
  home: string;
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

export interface ListFolderResponse extends FolderListing {
  home: string;
}
