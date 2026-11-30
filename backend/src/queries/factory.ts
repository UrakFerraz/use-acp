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
  FactoryPromptRow,
  FactoryPromptsResponse,
  FactoryRun,
  FactoryRunDetail,
  FactoryRunRow,
  FactoryRunSummary,
  FactoryRunsResponse,
  FactoryRunUsage,
} from "../contract.ts";
import type { Queryable } from "../db.ts";
import { num } from "./common.ts";

// ---------------------------------------------------------------------------
// Ingest: each array is a batch for one table, in the shapes above.
//
// Events, envelopes and gate results are append-only (client-minted id, ON CONFLICT DO NOTHING).
// Runs, phases, agent sessions and prompts are upserted by primary key, where:
//   - a column the row leaves out (NULL) keeps its stored value, so a phase-end row that only
//     says `status`/`ended_at` never wipes the `started_at` its phase-start row wrote;
//   - `WHERE rev <= EXCLUDED.rev` means a batch that arrives out of order never regresses a row;
//   - `archived` is never written, so archiving a run always survives a later state upsert;
//   - rows repeating a key inside one batch collapse to the highest rev first (DISTINCT ON), since
//     Postgres refuses to let one INSERT ... ON CONFLICT DO UPDATE touch the same row twice.
// ---------------------------------------------------------------------------

export interface IngestCounts {
  runs: number;
  phases: number;
  agents: number;
  events: number;
  envelopes: number;
  gates: number;
  prompts: number;
}

const RUN_COLUMNS = [
  "adw_id",
  "adw_name",
  "request",
  "engineer",
  "config_id",
  "status",
  "acp_session_id",
  "workspace",
  "error",
  "started_at",
  "ended_at",
  "total_tokens",
  "total_cost",
] as const;

const PHASE_COLUMNS = [
  "phase_id",
  "adw_id",
  "seq",
  "name",
  "kind",
  "owner",
  "description",
  "status",
  "attempt",
  "retries",
  "error",
  "started_at",
  "ended_at",
] as const;

const AGENT_SESSION_COLUMNS = [
  "adw_id",
  "agent",
  "coding_agent",
  "model",
  "thinking",
  "color",
  "purpose",
  "session_id",
  "context_tokens",
  "context_window",
  "last_used_at",
] as const;

const PROMPT_COLUMNS = [
  "id",
  "adw_id",
  "phase_id",
  "agent",
  "system_prompt",
  "user_prompt",
] as const;

const EVENT_COLUMNS = [
  "event_id",
  "adw_id",
  "phase_id",
  "parent_id",
  "type",
  "name",
  "tokens",
  "started_at",
  "ended_at",
] as const;

const ENVELOPE_COLUMNS = [
  "envelope_id",
  "adw_id",
  "phase_id",
  "agent",
  "output_type",
  "payload",
  "raw",
  "valid",
  "attempt",
  "created_at",
] as const;

const GATE_COLUMNS = [
  "id",
  "adw_id",
  "phase_id",
  "attempt",
  "gate",
  "passed",
  "violations",
  "checks",
  "created_at",
] as const;

/**
 * Builds the upsert described above for a table whose key is `keys`. `firstWins` names columns
 * that are set once (a start time): the first row's value is kept, falling back to the given SQL
 * default when that first row lacks it.
 */
export function upsertSql(
  table: string,
  keys: readonly string[],
  columns: readonly string[],
  firstWins: Record<string, string> = {},
) {
  const insertColumns = [...columns, "rev"];
  const selectList = columns
    .map((c) => (firstWins[c] ? `COALESCE(${c}, ${firstWins[c]}) AS ${c}` : c))
    .concat("COALESCE(rev, 0) AS rev");
  const updateSet = columns
    .filter((c) => !keys.includes(c))
    .map((c) =>
      firstWins[c]
        ? `${c} = COALESCE(${table}.${c}, EXCLUDED.${c})`
        : `${c} = COALESCE(EXCLUDED.${c}, ${table}.${c})`,
    )
    .concat("rev = EXCLUDED.rev", "updated_at = now()");
  const keyList = keys.join(", ");

  return `
    INSERT INTO ${table} (${insertColumns.join(", ")})
    SELECT DISTINCT ON (${keyList}) ${selectList.join(", ")}
    FROM jsonb_populate_recordset(null::${table}, $1::jsonb)
    ORDER BY ${keyList}, COALESCE(rev, 0) DESC
    ON CONFLICT (${keyList}) DO UPDATE
      SET ${updateSet.join(", ")}
      WHERE ${table}.rev <= EXCLUDED.rev`;
}

/**
 * Insert-only: an id the client already sent is dropped, never overwritten. `defaults` fills
 * NOT NULL columns the row may omit (jsonb_populate_recordset turns a missing key into NULL, and
 * an explicit NULL skips the column default).
 */
function insertOnlySql(
  table: string,
  key: string,
  columns: readonly string[],
  defaults: Record<string, string>,
): string {
  const selectList = columns.map((c) =>
    defaults[c] ? `COALESCE(${c}, ${defaults[c]}) AS ${c}` : c,
  );
  return `
    INSERT INTO ${table} (${columns.join(", ")})
    SELECT ${selectList.join(", ")}
    FROM jsonb_populate_recordset(null::${table}, $1::jsonb)
    ON CONFLICT (${key}) DO NOTHING`;
}

const RUN_SQL = upsertSql("factory_runs", ["adw_id"], RUN_COLUMNS, { started_at: "now()" });
const PHASE_SQL = upsertSql("factory_phases", ["phase_id"], PHASE_COLUMNS);
const AGENT_SESSION_SQL = upsertSql(
  "factory_agent_sessions",
  ["adw_id", "agent"],
  AGENT_SESSION_COLUMNS,
);
const PROMPT_SQL = upsertSql("factory_prompts", ["id"], PROMPT_COLUMNS);
const EVENT_SQL = insertOnlySql("factory_events", "event_id", [...EVENT_COLUMNS, "payload"], {
  payload: "'{}'::jsonb",
});
const ENVELOPE_SQL = insertOnlySql("factory_envelopes", "envelope_id", ENVELOPE_COLUMNS, {
  attempt: "0",
  created_at: "now()",
});
const GATE_SQL = insertOnlySql("factory_gate_results", "id", GATE_COLUMNS, {
  attempt: "1",
  violations: "'[]'::jsonb",
  checks: "'[]'::jsonb",
  created_at: "now()",
});

async function run(db: Queryable, sql: string, rows: unknown[] | undefined): Promise<number> {
  if (!rows || rows.length === 0) return 0;
  const result = await db.query(sql, [JSON.stringify(rows)]);
  return result.rowCount ?? 0;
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
    prompts?: FactoryPromptRow[];
  },
): Promise<IngestCounts> {
  const counts = {
    runs: await run(db, RUN_SQL, body.runs),
    phases: await run(db, PHASE_SQL, body.phases),
    agents: await run(db, AGENT_SESSION_SQL, body.agents),
    events: await run(db, EVENT_SQL, body.events),
    envelopes: await run(db, ENVELOPE_SQL, body.envelopes),
    gates: await run(db, GATE_SQL, body.gates),
    prompts: await run(db, PROMPT_SQL, body.prompts),
  };
  // Any row from a run's process shows that process is alive (see sweepStaleRuns)
  const adwIds = new Set<string>();
  for (const rows of Object.values(body)) {
    for (const row of rows ?? []) adwIds.add((row as { adw_id: string }).adw_id);
  }
  if (adwIds.size > 0) {
    await db.query(`UPDATE factory_runs SET heartbeat_at = now() WHERE adw_id = ANY($1::text[])`, [
      [...adwIds],
    ]);
  }
  return counts;
}

export interface StaleRun {
  adwId: string;
  /** When its process last sent anything, or null if it never did since heartbeats began */
  lastSeen: string | null;
}

/**
 * Fails the runs still `running` whose factory process has sent nothing for longer than `staleMs`
 * (it was killed, or the machine rebooted), along with their phases still `running`. A run from
 * before heartbeats existed counts from its last update. `rev` is left alone: if the process was
 * alive after all, its next heartbeat carries a higher rev and puts the run back to `running`.
 */
export async function sweepStaleRuns(db: Queryable, staleMs: number): Promise<StaleRun[]> {
  const { rows } = await db.query(
    `WITH stale AS (
       SELECT adw_id, heartbeat_at FROM factory_runs
       WHERE (status = 'running' OR status IS NULL)
         AND COALESCE(heartbeat_at, updated_at) < now() - make_interval(secs => $1)
       FOR UPDATE
     ), runs AS (
       UPDATE factory_runs r
       SET status = 'fail', ended_at = COALESCE(r.ended_at, now()), updated_at = now(),
           error = COALESCE(r.error, 'the factory process stopped reporting (' ||
             COALESCE('last seen ' || to_char(s.heartbeat_at AT TIME ZONE 'UTC',
               'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'no heartbeat') || '), which ended the run')
       FROM stale s WHERE r.adw_id = s.adw_id
       RETURNING r.adw_id, s.heartbeat_at
     ), phases AS (
       UPDATE factory_phases p
       SET status = 'fail', ended_at = COALESCE(p.ended_at, now()), updated_at = now(),
           error = COALESCE(p.error, 'the factory process stopped reporting, which ended the run')
       FROM runs WHERE p.adw_id = runs.adw_id AND p.status = 'running'
       RETURNING p.phase_id
     )
     SELECT adw_id, heartbeat_at FROM runs ORDER BY adw_id`,
    [staleMs / 1000],
  );
  return (rows as Array<{ adw_id: string; heartbeat_at: Date | null }>).map((row) => ({
    adwId: row.adw_id,
    lastSeen: row.heartbeat_at?.toISOString() ?? null,
  }));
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
  adw_name: string | null;
  request: string | null;
  engineer: string | null;
  config_id: string | null;
  status: string | null;
  acp_session_id: string | null;
  workspace: string | null;
  error: string | null;
  started_at: Date;
  ended_at: Date | null;
  total_tokens: string | number | null;
  total_cost: number | null;
  rev: string | number;
  archived: boolean;
  updated_at: Date;
}

interface PhaseRow {
  phase_id: string;
  adw_id: string;
  seq: number | null;
  name: string | null;
  kind: string | null;
  owner: string | null;
  description: string | null;
  status: string | null;
  attempt: number | null;
  retries: number | null;
  error: string | null;
  started_at: Date | null;
  ended_at: Date | null;
}

interface AgentSessionRow {
  adw_id: string;
  agent: string;
  coding_agent: string | null;
  model: string | null;
  thinking: string | null;
  color: string | null;
  purpose: string | null;
  session_id: string | null;
  context_tokens: number | null;
  context_window: number | null;
  created_at: Date;
  last_used_at: Date | null;
}

interface EventRow {
  event_id: string;
  cursor: string | number;
  adw_id: string;
  phase_id: string | null;
  parent_id: string | null;
  type: string;
  name: string | null;
  payload: Record<string, unknown>;
  tokens: number | null;
  started_at: Date;
  ended_at: Date | null;
}

interface EnvelopeRow {
  envelope_id: string;
  adw_id: string;
  phase_id: string;
  agent: string;
  output_type: string;
  payload: Record<string, unknown> | null;
  raw: string | null;
  valid: boolean;
  attempt: number;
  created_at: Date;
}

interface GateRow {
  id: string;
  adw_id: string;
  phase_id: string;
  attempt: number;
  gate: string;
  passed: boolean;
  violations: string[];
  checks: FactoryGateCheck[];
  created_at: Date;
}

const toRun = (row: RunRow): FactoryRun => ({
  adwId: row.adw_id,
  adwName: row.adw_name,
  request: row.request,
  engineer: row.engineer,
  configId: row.config_id,
  status: (row.status ?? "running") as FactoryRun["status"],
  acpSessionId: row.acp_session_id,
  workspace: row.workspace,
  error: row.error,
  startedAt: row.started_at.toISOString(),
  endedAt: row.ended_at?.toISOString() ?? null,
  totalTokens: num(row.total_tokens) ?? 0,
  totalCost: row.total_cost ?? 0,
  rev: num(row.rev) ?? 0,
  archived: row.archived,
  updatedAt: row.updated_at.toISOString(),
});

const toPhase = (row: PhaseRow): FactoryPhase => ({
  phaseId: row.phase_id,
  adwId: row.adw_id,
  seq: row.seq ?? 0,
  name: row.name ?? row.phase_id,
  kind: (row.kind ?? "code") as FactoryPhase["kind"],
  owner: row.owner,
  description: row.description,
  status: (row.status ?? "queued") as FactoryPhase["status"],
  attempt: row.attempt ?? 0,
  retries: row.retries ?? 0,
  error: row.error,
  startedAt: row.started_at?.toISOString() ?? null,
  endedAt: row.ended_at?.toISOString() ?? null,
});

const toAgentSession = (row: AgentSessionRow): FactoryAgentSession => ({
  adwId: row.adw_id,
  agent: row.agent,
  codingAgent: row.coding_agent,
  model: row.model,
  thinking: row.thinking,
  color: row.color,
  purpose: row.purpose,
  sessionId: row.session_id,
  contextTokens: row.context_tokens,
  contextWindow: row.context_window,
  createdAt: row.created_at.toISOString(),
  lastUsedAt: row.last_used_at?.toISOString() ?? null,
});

const toEvent = (row: EventRow): FactoryEvent => ({
  eventId: row.event_id,
  cursor: Number(row.cursor),
  adwId: row.adw_id,
  phaseId: row.phase_id,
  parentId: row.parent_id,
  type: row.type as FactoryEvent["type"],
  name: row.name,
  payload: row.payload,
  tokens: row.tokens,
  startedAt: row.started_at.toISOString(),
  endedAt: row.ended_at?.toISOString() ?? null,
});

const toEnvelope = (row: EnvelopeRow): FactoryEnvelope => ({
  envelopeId: row.envelope_id,
  adwId: row.adw_id,
  phaseId: row.phase_id,
  agent: row.agent,
  outputType: row.output_type,
  payload: row.payload,
  raw: row.raw,
  valid: row.valid,
  attempt: row.attempt,
  createdAt: row.created_at.toISOString(),
});

const toGate = (row: GateRow): FactoryGateResult => ({
  id: row.id,
  adwId: row.adw_id,
  phaseId: row.phase_id,
  attempt: row.attempt,
  gate: row.gate,
  passed: row.passed,
  violations: row.violations,
  checks: row.checks,
  createdAt: row.created_at.toISOString(),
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
    `SELECT * FROM factory_agent_sessions WHERE adw_id = ANY($1) ORDER BY adw_id, created_at`,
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
 * sessions embedded so the runs grid renders from one response.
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

/** Upstream's "read" is input + cache writes (tokens the model ingested fresh), "written" is output. */
async function runUsage(db: Queryable, adwId: string): Promise<FactoryRunUsage> {
  const result = await db.query(
    `SELECT
       COALESCE(SUM(COALESCE((payload->'usage'->>'input_tokens')::bigint, 0)
                  + COALESCE((payload->'usage'->>'cache_write_tokens')::bigint, 0)), 0) AS read,
       COALESCE(SUM(COALESCE((payload->'usage'->>'output_tokens')::bigint, 0)), 0) AS written
     FROM factory_events WHERE adw_id = $1 AND type = 'agent_end'`,
    [adwId],
  );
  const row = result.rows[0] as { read: string | number; written: string | number } | undefined;
  return { read: num(row?.read) ?? 0, written: num(row?.written) ?? 0 };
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
    usage: await runUsage(db, adwId),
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
      ORDER BY created_at ASC, envelope_id ASC`,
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

/** The compiled prompts of a phase's agent call; nulls when that phase sent none. */
export async function getPrompts(
  db: Queryable,
  adwId: string,
  phaseId: string,
): Promise<FactoryPromptsResponse> {
  const result = await db.query(
    `SELECT agent, system_prompt, user_prompt FROM factory_prompts
      WHERE adw_id = $1 AND phase_id = $2 ORDER BY updated_at DESC LIMIT 1`,
    [adwId, phaseId],
  );
  const row = result.rows[0] as
    | { agent: string; system_prompt: string | null; user_prompt: string | null }
    | undefined;
  return {
    agent: row?.agent ?? null,
    system: row?.system_prompt ?? null,
    user: row?.user_prompt ?? null,
  };
}
