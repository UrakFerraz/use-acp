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

// ---------------------------------------------------------------------------
// Software factory (POST /api/factory/ingest, GET /api/factory/*)
//
// Reads are camelCase views; writes (POST /ingest) are snake_case rows in each table's own shape,
// same convention as the observability events above.
// ---------------------------------------------------------------------------

export type FactoryRunStatus = "running" | "success" | "failed" | "cancelled";
export type FactoryPhaseStatus = "pending" | "running" | "success" | "failed" | "skipped";
export type FactoryPhaseKind =
  | "scout"
  | "plan"
  | "build"
  | "test"
  | "review"
  | "document"
  | "verify"
  | "changes"
  | "commit";
export type FactoryEventType =
  | "run_start"
  | "run_end"
  | "phase_start"
  | "phase_end"
  | "agent_start"
  | "agent_end"
  | "tool_call"
  | "fix_attempt"
  | "gate"
  | "commit"
  | "log"
  | "error";
export type FactoryAgentSessionStatus = "active" | "closed" | "error";

// --- write rows (POST /api/factory/ingest), snake_case, one shape per table -------------------

export interface FactoryRunRow {
  adw_id: string;
  adw: string;
  roster_id?: string | null;
  status: FactoryRunStatus;
  acp_session_id?: string | null;
  workspace?: string | null;
  started_at: string;
  ended_at?: string | null;
  reason?: string | null;
  rev?: number | null;
  attributes?: Record<string, unknown>;
}

export interface FactoryPhaseRow {
  id: string;
  adw_id: string;
  seq: number;
  name: string;
  kind: FactoryPhaseKind;
  status: FactoryPhaseStatus;
  description?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  accepted?: boolean | null;
  reason?: string | null;
  rev?: number | null;
  attributes?: Record<string, unknown>;
}

export interface FactoryEventRow {
  id: string;
  adw_id: string;
  phase_id?: string | null;
  type: FactoryEventType;
  occurred_at: string;
  role?: string | null;
  message?: string | null;
  payload?: Record<string, unknown>;
}

export interface FactoryEnvelopeRow {
  id: string;
  adw_id: string;
  phase_id: string;
  role: string;
  attempt?: number | null;
  valid: boolean;
  raw?: string | null;
  data?: Record<string, unknown>;
  errors?: unknown[] | null;
  rev?: number | null;
}

export interface FactoryGateRow {
  id: string;
  adw_id: string;
  phase_id: string;
  attempt?: number | null;
  passed: boolean;
  checks?: Array<{ name: string; passed: boolean; message?: string | null }>;
  rev?: number | null;
}

export interface FactoryAgentSessionRow {
  id: string;
  adw_id: string;
  role: string;
  agent_id: string;
  ws_url?: string | null;
  model?: string | null;
  effort?: string | null;
  acp_session_id?: string | null;
  status: FactoryAgentSessionStatus;
  started_at?: string | null;
  ended_at?: string | null;
  rev?: number | null;
  attributes?: Record<string, unknown>;
}

/** POST /api/factory/ingest body: any subset of the six arrays, at least one non-empty. */
export interface FactoryIngestBody {
  runs?: FactoryRunRow[];
  phases?: FactoryPhaseRow[];
  agents?: FactoryAgentSessionRow[];
  events?: FactoryEventRow[];
  envelopes?: FactoryEnvelopeRow[];
  gates?: FactoryGateRow[];
}

// --- read views (GET /api/factory/*), camelCase -------------------------------------------------

export interface FactoryRun {
  adwId: string;
  adw: string;
  rosterId: string | null;
  status: FactoryRunStatus;
  acpSessionId: string | null;
  workspace: string | null;
  startedAt: string;
  endedAt: string | null;
  reason: string | null;
  rev: number;
  archived: boolean;
  updatedAt: string;
  attributes: Record<string, unknown>;
}

export interface FactoryPhase {
  id: string;
  adwId: string;
  seq: number;
  name: string;
  kind: FactoryPhaseKind;
  status: FactoryPhaseStatus;
  description: string | null;
  startedAt: string | null;
  endedAt: string | null;
  accepted: boolean | null;
  reason: string | null;
  rev: number;
  archived: boolean;
  updatedAt: string;
  attributes: Record<string, unknown>;
}

export interface FactoryAgentSession {
  id: string;
  adwId: string;
  role: string;
  agentId: string;
  wsUrl: string | null;
  model: string | null;
  effort: string | null;
  acpSessionId: string | null;
  status: FactoryAgentSessionStatus;
  startedAt: string | null;
  endedAt: string | null;
  rev: number;
  archived: boolean;
  updatedAt: string;
  attributes: Record<string, unknown>;
}

export interface FactoryEvent {
  id: string;
  cursor: number;
  adwId: string;
  phaseId: string | null;
  type: FactoryEventType;
  occurredAt: string;
  receivedAt: string;
  role: string | null;
  message: string | null;
  payload: Record<string, unknown>;
}

export interface FactoryEnvelope {
  id: string;
  adwId: string;
  phaseId: string;
  role: string;
  attempt: number;
  valid: boolean;
  raw: string | null;
  data: Record<string, unknown>;
  errors: unknown[] | null;
  rev: number;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FactoryGateCheck {
  name: string;
  passed: boolean;
  message: string | null;
}

export interface FactoryGateResult {
  id: string;
  adwId: string;
  phaseId: string;
  attempt: number;
  passed: boolean;
  checks: FactoryGateCheck[];
  rev: number;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One run in the list view, with its phases and agent sessions embedded. */
export interface FactoryRunSummary extends FactoryRun {
  phases: FactoryPhase[];
  agents: FactoryAgentSession[];
}

export interface FactoryRunsResponse {
  runs: FactoryRunSummary[];
}

/** GET /api/factory/runs/:adwId: same embedding as the summary, kept as its own type per the run detail page. */
export interface FactoryRunDetail extends FactoryRun {
  phases: FactoryPhase[];
  agents: FactoryAgentSession[];
}

export interface FactoryEventsPage {
  events: FactoryEvent[];
  /** Pass as `after` for the next page; null when there is nothing newer yet */
  nextCursor: number | null;
  hasMore: boolean;
}

export interface FactoryEnvelopesResponse {
  envelopes: FactoryEnvelope[];
}

export interface FactoryGatesResponse {
  gates: FactoryGateResult[];
}
