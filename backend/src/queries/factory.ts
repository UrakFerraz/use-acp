import type {
  FactoryAgentSession,
  FactoryAgentSessionRow,
  FactoryEnvelope,
  FactoryEnvelopeRow,
  FactoryEnvelopesResponse,
  FactoryEvent,
  FactoryEventRow,
  FactoryEventsPage,
  FactoryGateCheck,
  FactoryGateResult,
  FactoryGateRow,
  FactoryGatesResponse,
  FactoryPhase,
  FactoryPhaseRow,
  FactoryRun,
  FactoryRunDetail,
  FactoryRunRow,
  FactoryRunSummary,
  FactoryRunsResponse,
} from "../contract.ts";
import type { Queryable } from "../db.ts";
import { num } from "./common.ts";

// ---------------------------------------------------------------------------
// Ingest: each array is a batch for one table, in the shapes above.
//
// `factory_events` is append-only (client-minted id, ON CONFLICT DO NOTHING), same as
// observability_events. Every other table is upserted by its primary key with
// `WHERE rev <= EXCLUDED.rev`, so a batch that arrives out of order never regresses a row, and
// `archived` is never in the SET list, so archiving a run always survives a later state upsert.
// ---------------------------------------------------------------------------

export interface IngestCounts {
  runs: number;
  phases: number;
  agents: number;
  events: number;
  envelopes: number;
  gates: number;
}

const RUN_COLUMNS = [
  "adw_id",
  "adw",
  "roster_id",
  "status",
  "acp_session_id",
  "workspace",
  "started_at",
  "ended_at",
  "reason",
] as const;

const PHASE_COLUMNS = [
  "id",
  "adw_id",
  "seq",
  "name",
  "kind",
  "status",
  "description",
  "started_at",
  "ended_at",
  "accepted",
  "reason",
] as const;

const AGENT_SESSION_COLUMNS = [
  "id",
  "adw_id",
  "role",
  "agent_id",
  "ws_url",
  "model",
  "effort",
  "acp_session_id",
  "status",
  "started_at",
  "ended_at",
] as const;

const EVENT_COLUMNS = [
  "id",
  "adw_id",
  "phase_id",
  "type",
  "occurred_at",
  "role",
  "message",
] as const;

const ENVELOPE_COLUMNS = [
  "id",
  "adw_id",
  "phase_id",
  "role",
  "attempt",
  "valid",
  "raw",
  "errors",
] as const;

const GATE_COLUMNS = ["id", "adw_id", "phase_id", "attempt", "passed"] as const;

/**
 * Builds an upsert that never regresses `rev` and never touches `archived`.
 *
 * `zeroDefaults` names columns that are NOT NULL DEFAULT 0 but optional in the request body
 * (e.g. `attempt`): jsonb_populate_recordset yields NULL for a key the JSON lacks, which an
 * explicit NULL would insert straight past the column default, so those need the same COALESCE
 * treatment as `rev`.
 */
function upsertSql(
  table: string,
  conflictKey: string,
  columns: readonly string[],
  jsonColumn: string,
  zeroDefaults: readonly string[] = [],
  jsonDefault = "'{}'::jsonb",
): string {
  const withRev = [...columns, "rev"];
  const selectList = withRev
    .map((c) => (c === "rev" || zeroDefaults.includes(c) ? `COALESCE(${c}, 0) AS ${c}` : c))
    .concat(`COALESCE(${jsonColumn}, ${jsonDefault}) AS ${jsonColumn}`);
  const insertColumns = [...withRev, jsonColumn];
  const updateSet = insertColumns
    .filter((c) => c !== conflictKey)
    .map((c) => `${c} = EXCLUDED.${c}`)
    .concat("updated_at = now()");

  return `
    INSERT INTO ${table} (${insertColumns.join(", ")})
    SELECT ${selectList.join(", ")}
    FROM jsonb_populate_recordset(null::${table}, $1::jsonb)
    ON CONFLICT (${conflictKey}) DO UPDATE
      SET ${updateSet.join(", ")}
      WHERE ${table}.rev <= EXCLUDED.rev`;
}

/** Insert-only table: an event id the client already sent is dropped, never overwritten. */
function insertOnlySql(table: string, columns: readonly string[], jsonColumn: string): string {
  const selectList = [...columns, `COALESCE(${jsonColumn}, '{}'::jsonb) AS ${jsonColumn}`];
  return `
    INSERT INTO ${table} (${columns.join(", ")}, ${jsonColumn})
    SELECT ${selectList.join(", ")}
    FROM jsonb_populate_recordset(null::${table}, $1::jsonb)
    ON CONFLICT (id) DO NOTHING`;
}

const RUN_SQL = upsertSql("factory_runs", "adw_id", RUN_COLUMNS, "attributes");
const PHASE_SQL = upsertSql("factory_phases", "id", PHASE_COLUMNS, "attributes");
const AGENT_SESSION_SQL = upsertSql(
  "factory_agent_sessions",
  "id",
  AGENT_SESSION_COLUMNS,
  "attributes",
);
const EVENT_SQL = insertOnlySql("factory_events", EVENT_COLUMNS, "payload");
const ENVELOPE_SQL = upsertSql("factory_envelopes", "id", ENVELOPE_COLUMNS, "data", ["attempt"]);
const GATE_SQL = upsertSql(
  "factory_gate_results",
  "id",
  GATE_COLUMNS,
  "checks",
  ["attempt"],
  "'[]'::jsonb",
);

async function run(db: Queryable, sql: string, rows: unknown[] | undefined): Promise<number> {
  if (!rows || rows.length === 0) return 0;
  const result = await db.query(sql, [JSON.stringify(rows)]);
  return result.rowCount ?? 0;
}

/** gates rows carry `checks` (an array) in the JSON column slot the other tables use for an object. */
function gateRows(rows: FactoryGateRow[] | undefined) {
  return rows?.map((row) => ({ ...row, checks: row.checks ?? [] }));
}

export async function ingestFactory(
  db: Queryable,
  body: {
    runs?: FactoryRunRow[];
    phases?: FactoryPhaseRow[];
    agents?: FactoryAgentSessionRow[];
    events?: FactoryEventRow[];
    envelopes?: FactoryEnvelopeRow[];
    gates?: FactoryGateRow[];
  },
): Promise<IngestCounts> {
  return {
    runs: await run(db, RUN_SQL, body.runs),
    phases: await run(db, PHASE_SQL, body.phases),
    agents: await run(db, AGENT_SESSION_SQL, body.agents),
    events: await run(db, EVENT_SQL, body.events),
    envelopes: await run(db, ENVELOPE_SQL, body.envelopes),
    gates: await run(db, GATE_SQL, gateRows(body.gates)),
  };
}

export async function setRunArchived(
  db: Queryable,
  adwId: string,
  archived: boolean,
): Promise<boolean> {
  const result = await db.query(
    `UPDATE factory_runs SET archived = $1, updated_at = now() WHERE adw_id = $2`,
    [archived, adwId],
  );
  return (result.rowCount ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

interface RunRow {
  adw_id: string;
  adw: string;
  roster_id: string | null;
  status: string;
  acp_session_id: string | null;
  workspace: string | null;
  started_at: Date;
  ended_at: Date | null;
  reason: string | null;
  rev: string | number;
  archived: boolean;
  updated_at: Date;
  attributes: Record<string, unknown>;
}

interface PhaseRow {
  id: string;
  adw_id: string;
  seq: number;
  name: string;
  kind: string;
  status: string;
  description: string | null;
  started_at: Date | null;
  ended_at: Date | null;
  accepted: boolean | null;
  reason: string | null;
  rev: string | number;
  archived: boolean;
  updated_at: Date;
  attributes: Record<string, unknown>;
}

interface AgentSessionRow {
  id: string;
  adw_id: string;
  role: string;
  agent_id: string;
  ws_url: string | null;
  model: string | null;
  effort: string | null;
  acp_session_id: string | null;
  status: string;
  started_at: Date | null;
  ended_at: Date | null;
  rev: string | number;
  archived: boolean;
  updated_at: Date;
  attributes: Record<string, unknown>;
}

interface EventRow {
  id: string;
  cursor: string | number;
  adw_id: string;
  phase_id: string | null;
  type: string;
  occurred_at: Date;
  received_at: Date;
  role: string | null;
  message: string | null;
  payload: Record<string, unknown>;
}

interface EnvelopeRow {
  id: string;
  adw_id: string;
  phase_id: string;
  role: string;
  attempt: number;
  valid: boolean;
  raw: string | null;
  data: Record<string, unknown>;
  errors: unknown[] | null;
  rev: string | number;
  archived: boolean;
  created_at: Date;
  updated_at: Date;
}

interface GateRow {
  id: string;
  adw_id: string;
  phase_id: string;
  attempt: number;
  passed: boolean;
  checks: FactoryGateCheck[];
  rev: string | number;
  archived: boolean;
  created_at: Date;
  updated_at: Date;
}

const toRun = (row: RunRow): FactoryRun => ({
  adwId: row.adw_id,
  adw: row.adw,
  rosterId: row.roster_id,
  status: row.status as FactoryRun["status"],
  acpSessionId: row.acp_session_id,
  workspace: row.workspace,
  startedAt: row.started_at.toISOString(),
  endedAt: row.ended_at?.toISOString() ?? null,
  reason: row.reason,
  rev: num(row.rev) ?? 0,
  archived: row.archived,
  updatedAt: row.updated_at.toISOString(),
  attributes: row.attributes,
});

const toPhase = (row: PhaseRow): FactoryPhase => ({
  id: row.id,
  adwId: row.adw_id,
  seq: row.seq,
  name: row.name,
  kind: row.kind as FactoryPhase["kind"],
  status: row.status as FactoryPhase["status"],
  description: row.description,
  startedAt: row.started_at?.toISOString() ?? null,
  endedAt: row.ended_at?.toISOString() ?? null,
  accepted: row.accepted,
  reason: row.reason,
  rev: num(row.rev) ?? 0,
  archived: row.archived,
  updatedAt: row.updated_at.toISOString(),
  attributes: row.attributes,
});

const toAgentSession = (row: AgentSessionRow): FactoryAgentSession => ({
  id: row.id,
  adwId: row.adw_id,
  role: row.role,
  agentId: row.agent_id,
  wsUrl: row.ws_url,
  model: row.model,
  effort: row.effort,
  acpSessionId: row.acp_session_id,
  status: row.status as FactoryAgentSession["status"],
  startedAt: row.started_at?.toISOString() ?? null,
  endedAt: row.ended_at?.toISOString() ?? null,
  rev: num(row.rev) ?? 0,
  archived: row.archived,
  updatedAt: row.updated_at.toISOString(),
  attributes: row.attributes,
});

const toEvent = (row: EventRow): FactoryEvent => ({
  id: row.id,
  cursor: Number(row.cursor),
  adwId: row.adw_id,
  phaseId: row.phase_id,
  type: row.type as FactoryEvent["type"],
  occurredAt: row.occurred_at.toISOString(),
  receivedAt: row.received_at.toISOString(),
  role: row.role,
  message: row.message,
  payload: row.payload,
});

const toEnvelope = (row: EnvelopeRow): FactoryEnvelope => ({
  id: row.id,
  adwId: row.adw_id,
  phaseId: row.phase_id,
  role: row.role,
  attempt: row.attempt,
  valid: row.valid,
  raw: row.raw,
  data: row.data,
  errors: row.errors,
  rev: num(row.rev) ?? 0,
  archived: row.archived,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const toGate = (row: GateRow): FactoryGateResult => ({
  id: row.id,
  adwId: row.adw_id,
  phaseId: row.phase_id,
  attempt: row.attempt,
  passed: row.passed,
  checks: row.checks,
  rev: num(row.rev) ?? 0,
  archived: row.archived,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

export interface RunFilters {
  status?: string;
  acpSessionId?: string;
  includeArchived: boolean;
}

/** The keyset cursor is opaque to callers: the last row's (started_at, adw_id). */
export function encodeRunCursor(startedAt: Date, adwId: string): string {
  return Buffer.from(JSON.stringify([startedAt.toISOString(), adwId])).toString("base64url");
}

export function decodeRunCursor(cursor: string): { startedAt: string; adwId: string } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      Array.isArray(parsed) &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string" &&
      !Number.isNaN(Date.parse(parsed[0]))
    ) {
      return { startedAt: parsed[0], adwId: parsed[1] };
    }
  } catch {}
  return null;
}

async function embedPhasesAndAgents(
  db: Queryable,
  adwIds: string[],
): Promise<{ phases: Map<string, FactoryPhase[]>; agents: Map<string, FactoryAgentSession[]> }> {
  const phases = new Map<string, FactoryPhase[]>();
  const agents = new Map<string, FactoryAgentSession[]>();
  if (adwIds.length === 0) return { phases, agents };

  const phaseRows = await db.query(
    `SELECT * FROM factory_phases WHERE adw_id = ANY($1) ORDER BY adw_id, seq`,
    [adwIds],
  );
  for (const row of phaseRows.rows as PhaseRow[]) {
    const list = phases.get(row.adw_id) ?? [];
    list.push(toPhase(row));
    phases.set(row.adw_id, list);
  }

  const agentRows = await db.query(
    `SELECT * FROM factory_agent_sessions WHERE adw_id = ANY($1) ORDER BY adw_id, role`,
    [adwIds],
  );
  for (const row of agentRows.rows as AgentSessionRow[]) {
    const list = agents.get(row.adw_id) ?? [];
    list.push(toAgentSession(row));
    agents.set(row.adw_id, list);
  }

  return { phases, agents };
}

/**
 * Runs newest first, keyset-paginated on (started_at, adw_id), each with its phases and agent
 * sessions embedded so the runs list and its swimlane cards render from one response.
 */
export async function listRuns(
  db: Queryable,
  filters: RunFilters,
  limit: number,
  cursor: { startedAt: string; adwId: string } | null,
): Promise<FactoryRunsResponse> {
  const params: unknown[] = [];
  const conditions: string[] = [];
  const add = (fragment: string, value: unknown) => {
    params.push(value);
    conditions.push(fragment.replace("?", `$${params.length}`));
  };

  if (!filters.includeArchived) conditions.push("archived = false");
  if (filters.status) add("status = ?", filters.status);
  if (filters.acpSessionId) add("acp_session_id = ?", filters.acpSessionId);
  if (cursor) {
    params.push(cursor.startedAt, cursor.adwId);
    conditions.push(`(started_at, adw_id) < ($${params.length - 1}, $${params.length})`);
  }
  params.push(limit + 1);

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await db.query(
    `SELECT * FROM factory_runs ${where}
      ORDER BY started_at DESC, adw_id DESC LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows as RunRow[];
  const page = rows.slice(0, limit);

  const { phases, agents } = await embedPhasesAndAgents(
    db,
    page.map((row) => row.adw_id),
  );

  const runs: FactoryRunSummary[] = page.map((row) => ({
    ...toRun(row),
    phases: phases.get(row.adw_id) ?? [],
    agents: agents.get(row.adw_id) ?? [],
  }));

  return { runs };
}

export async function getRunDetail(db: Queryable, adwId: string): Promise<FactoryRunDetail | null> {
  const result = await db.query(`SELECT * FROM factory_runs WHERE adw_id = $1`, [adwId]);
  const row = result.rows[0] as RunRow | undefined;
  if (!row) return null;

  const { phases, agents } = await embedPhasesAndAgents(db, [adwId]);
  return {
    ...toRun(row),
    phases: phases.get(adwId) ?? [],
    agents: agents.get(adwId) ?? [],
  };
}

export async function runExists(db: Queryable, adwId: string): Promise<boolean> {
  const result = await db.query(`SELECT 1 FROM factory_runs WHERE adw_id = $1`, [adwId]);
  return result.rows.length > 0;
}

/**
 * Events after `after` (exclusive), oldest first, for a run's live feed. `nextCursor` is always
 * the highest cursor seen so far -- even on an empty page -- so a poller can keep passing it back
 * as `after` without tracking state of its own.
 */
export async function eventsPage(
  db: Queryable,
  adwId: string,
  after: number | null,
  limit: number,
  phaseId: string | null,
): Promise<FactoryEventsPage> {
  const params: unknown[] = [adwId];
  const conditions = ["adw_id = $1"];
  if (after !== null) {
    params.push(after);
    conditions.push(`cursor > $${params.length}`);
  }
  if (phaseId !== null) {
    params.push(phaseId);
    conditions.push(`phase_id = $${params.length}`);
  }
  params.push(limit + 1);

  const result = await db.query(
    `SELECT * FROM factory_events WHERE ${conditions.join(" AND ")}
      ORDER BY cursor ASC LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows as EventRow[];
  const page = rows.slice(0, limit);
  const events = page.map(toEvent);
  const hasMore = rows.length > limit;
  const last = events[events.length - 1];

  return {
    events,
    nextCursor: last ? last.cursor : after,
    hasMore,
  };
}

export async function listEnvelopes(
  db: Queryable,
  adwId: string,
  phaseId: string | null,
): Promise<FactoryEnvelopesResponse> {
  const params: unknown[] = [adwId];
  const conditions = ["adw_id = $1"];
  if (phaseId !== null) {
    params.push(phaseId);
    conditions.push(`phase_id = $${params.length}`);
  }
  const result = await db.query(
    `SELECT * FROM factory_envelopes WHERE ${conditions.join(" AND ")}
      ORDER BY created_at ASC, id ASC`,
    params,
  );
  return { envelopes: (result.rows as EnvelopeRow[]).map(toEnvelope) };
}

export async function listGates(
  db: Queryable,
  adwId: string,
  phaseId: string | null,
): Promise<FactoryGatesResponse> {
  const params: unknown[] = [adwId];
  const conditions = ["adw_id = $1"];
  if (phaseId !== null) {
    params.push(phaseId);
    conditions.push(`phase_id = $${params.length}`);
  }
  const result = await db.query(
    `SELECT * FROM factory_gate_results WHERE ${conditions.join(" AND ")}
      ORDER BY created_at ASC, id ASC`,
    params,
  );
  return { gates: (result.rows as GateRow[]).map(toGate) };
}
