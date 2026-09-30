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
// The trace of a super-simple-software-factory run, in the same shape as upstream's tracer.py.
// Reads are camelCase views; writes (POST /ingest) are snake_case rows in each table's own shape,
// same convention as the observability events above.
// ---------------------------------------------------------------------------

export type FactoryRunStatus = "running" | "success" | "fail" | "cancelled";
export type FactoryPhaseStatus = "queued" | "running" | "success" | "fail";
/** engineer: the human's request; agent: a coding-agent turn; code: deterministic work */
export type FactoryPhaseKind = "engineer" | "agent" | "code";
export type FactoryEventType =
  | "phase_start"
  | "phase_end"
  | "agent_start"
  | "agent_end"
  | "tool_call"
  | "handoff"
  | "gate_pass"
  | "gate_fail"
  | "log"
  | "error";

export const FACTORY_EVENT_TYPES: readonly FactoryEventType[] = [
  "phase_start",
  "phase_end",
  "agent_start",
  "agent_end",
  "tool_call",
  "handoff",
  "gate_pass",
  "gate_fail",
  "log",
  "error",
];

/** Billed spend of one agent turn (or phase), in upstream's field names. Costs are USD. */
export interface FactoryUsageBreakdown {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  /** thinking tokens, a subset of output_tokens */
  reasoning_tokens?: number;
  total_tokens: number;
  input_cost?: number;
  output_cost?: number;
  cache_read_cost?: number;
  cache_write_cost?: number;
  total_cost: number;
}

/** `agent_start` payload: the resolved agent config for this call. */
export interface FactoryAgentStartPayload {
  coding_agent?: string;
  model?: string | null;
  thinking?: string | null;
  color?: string | null;
  session_id?: string | null;
  purpose?: string | null;
  tools?: string[] | null;
  harness_engineering?: string[];
  writes?: string[] | null;
}

/** `agent_end` payload. */
export interface FactoryAgentEndPayload {
  cost?: number;
  usage?: FactoryUsageBreakdown;
  context_tokens?: number | null;
  context_window?: number | null;
}

/** `tool_call` payload; the event's started_at/ended_at carry the call's real span. */
export interface FactoryToolCallPayload {
  tool?: string;
  tool_call_id?: string;
  args?: unknown;
  result_snippet?: string;
  ok?: boolean;
  duration_ms?: number;
  agent?: string;
}

/** One item a gate verified, with the evidence ("exists, 2.1KB"). */
export interface FactoryGateCheck {
  item: string;
  ok: boolean;
  note: string;
}

// --- write rows (POST /api/factory/ingest), snake_case, one shape per table -------------------

export interface FactoryRunRow {
  adw_id: string;
  adw_name?: string | null;
  request?: string | null;
  engineer?: string | null;
  config_id?: string | null;
  status?: FactoryRunStatus | null;
  acp_session_id?: string | null;
  workspace?: string | null;
  error?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  total_tokens?: number | null;
  total_cost?: number | null;
  rev?: number | null;
}

export interface FactoryPhaseRow {
  phase_id: string;
  adw_id: string;
  seq?: number | null;
  name?: string | null;
  kind?: FactoryPhaseKind | null;
  owner?: string | null;
  description?: string | null;
  status?: FactoryPhaseStatus | null;
  attempt?: number | null;
  retries?: number | null;
  error?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  rev?: number | null;
}

export interface FactoryEventRow {
  event_id: string;
  adw_id: string;
  phase_id?: string | null;
  parent_id?: string | null;
  type: FactoryEventType;
  name?: string | null;
  payload?: Record<string, unknown>;
  tokens?: number | null;
  started_at: string;
  ended_at?: string | null;
}

export interface FactoryEnvelopeRow {
  envelope_id: string;
  adw_id: string;
  phase_id: string;
  agent: string;
  output_type: string;
  payload?: Record<string, unknown> | null;
  raw?: string | null;
  valid: boolean;
  attempt?: number | null;
  created_at?: string | null;
}

export interface FactoryGateRow {
  id: string;
  adw_id: string;
  phase_id: string;
  attempt?: number | null;
  gate: string;
  passed: boolean;
  violations?: string[];
  checks?: FactoryGateCheck[];
  created_at?: string | null;
}

export interface FactoryAgentSessionRow {
  adw_id: string;
  agent: string;
  coding_agent?: string | null;
  model?: string | null;
  thinking?: string | null;
  color?: string | null;
  purpose?: string | null;
  session_id?: string | null;
  context_tokens?: number | null;
  context_window?: number | null;
  last_used_at?: string | null;
  rev?: number | null;
}

export interface FactoryPromptRow {
  id: string;
  adw_id: string;
  phase_id: string;
  agent: string;
  system_prompt?: string | null;
  user_prompt?: string | null;
  rev?: number | null;
}

/** POST /api/factory/ingest body: any subset of the arrays, at least one non-empty. */
export interface FactoryIngestBody {
  runs?: FactoryRunRow[];
  phases?: FactoryPhaseRow[];
  agents?: FactoryAgentSessionRow[];
  events?: FactoryEventRow[];
  envelopes?: FactoryEnvelopeRow[];
  gates?: FactoryGateRow[];
  prompts?: FactoryPromptRow[];
}

// --- read views (GET /api/factory/*), camelCase -------------------------------------------------

export interface FactoryRun {
  adwId: string;
  adwName: string | null;
  request: string | null;
  engineer: string | null;
  configId: string | null;
  status: FactoryRunStatus;
  acpSessionId: string | null;
  workspace: string | null;
  error: string | null;
  startedAt: string;
  endedAt: string | null;
  totalTokens: number;
  totalCost: number;
  rev: number;
  archived: boolean;
  updatedAt: string;
}

export interface FactoryPhase {
  phaseId: string;
  adwId: string;
  seq: number;
  name: string;
  kind: FactoryPhaseKind;
  owner: string | null;
  description: string | null;
  status: FactoryPhaseStatus;
  attempt: number;
  retries: number;
  error: string | null;
  startedAt: string | null;
  endedAt: string | null;
}

export interface FactoryAgentSession {
  adwId: string;
  agent: string;
  codingAgent: string | null;
  model: string | null;
  thinking: string | null;
  color: string | null;
  purpose: string | null;
  sessionId: string | null;
  contextTokens: number | null;
  contextWindow: number | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface FactoryEvent {
  eventId: string;
  cursor: number;
  adwId: string;
  phaseId: string | null;
  parentId: string | null;
  type: FactoryEventType;
  name: string | null;
  payload: Record<string, unknown>;
  tokens: number | null;
  startedAt: string;
  endedAt: string | null;
}

export interface FactoryEnvelope {
  envelopeId: string;
  adwId: string;
  phaseId: string;
  agent: string;
  outputType: string;
  payload: Record<string, unknown> | null;
  raw: string | null;
  valid: boolean;
  attempt: number;
  createdAt: string;
}

export interface FactoryGateResult {
  id: string;
  adwId: string;
  phaseId: string;
  attempt: number;
  gate: string;
  passed: boolean;
  violations: string[];
  checks: FactoryGateCheck[];
  createdAt: string;
}

/** Tokens the run's agents read (input + cache writes) and wrote (output), from agent_end. */
export interface FactoryRunUsage {
  read: number;
  written: number;
}

/** One run in the list view, with its phases and agent sessions embedded. */
export interface FactoryRunSummary extends FactoryRun {
  phases: FactoryPhase[];
  agents: FactoryAgentSession[];
}

export interface FactoryRunsResponse {
  runs: FactoryRunSummary[];
}

/** GET /api/factory/runs/:adwId */
export interface FactoryRunDetail extends FactoryRunSummary {
  usage: FactoryRunUsage;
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

/** GET /api/factory/runs/:adwId/phases/:phaseId/prompts: the compiled prompts of that phase's agent call. */
export interface FactoryPromptsResponse {
  agent: string | null;
  system: string | null;
  user: string | null;
}
