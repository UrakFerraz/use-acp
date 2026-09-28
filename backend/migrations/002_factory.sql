-- Trace tables for the Software Factory: deterministic ADW (AI Developer Workflow) runs that
-- drive ACP agents through fixed phases (scout, plan, build, test, review, document, verify).
--
-- Rules every query and the ingest route rely on:
--
--   1. No foreign keys, same as 001: a batch may split a run's rows across requests, and a row
--      may arrive before the row it "belongs to" (e.g. an event before its phase).
--   2. `factory_events` is append-only, like `observability_events`: `id` is minted by the
--      client, so a retried batch is a no-op (ON CONFLICT DO NOTHING). `cursor` is a server-
--      assigned identity column, so polling with `cursor > $after` sees rows in arrival order
--      even when `occurred_at` clocks disagree across processes.
--   3. Every other factory table is upsertable and carries `rev` and `updated_at`: the tracer
--      resends the latest state of a run/phase/envelope/gate/session as it changes, and a batch
--      that arrives out of order (retries, concurrent flushes) must never regress it. An upsert
--      only applies `WHERE rev <= EXCLUDED.rev`, and never writes `archived`, so archiving (a
--      separate endpoint) always survives a later state upsert.

CREATE TABLE IF NOT EXISTS factory_runs (
  adw_id       text PRIMARY KEY,
  -- which ADW workflow this run executes: prompt, scout, plan, build, plan_build,
  -- plan_build_test, simple_sdlc
  adw          text NOT NULL,
  roster_id    text,
  status       text NOT NULL CHECK (status IN ('running', 'success', 'failed', 'cancelled')),
  -- the ACP session (in the factory agent) this run was started from, for the "this chat" filter
  acp_session_id text,
  workspace    text,
  started_at   timestamptz NOT NULL,
  ended_at     timestamptz,
  reason       text,

  rev          bigint NOT NULL DEFAULT 0,
  archived     boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  attributes   jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS factory_runs_started    ON factory_runs (started_at DESC);
CREATE INDEX IF NOT EXISTS factory_runs_session     ON factory_runs (acp_session_id)
  WHERE acp_session_id IS NOT NULL;
-- The list view polls this specifically to know whether to keep polling fast.
CREATE INDEX IF NOT EXISTS factory_runs_running     ON factory_runs (started_at DESC)
  WHERE status = 'running';

CREATE TABLE IF NOT EXISTS factory_phases (
  -- minted by the runner as `${adwId}_${seq:02}_${name}`
  id           text PRIMARY KEY,
  adw_id       text NOT NULL,
  seq          integer NOT NULL,
  name         text NOT NULL,
  kind         text NOT NULL CHECK (
    kind IN ('scout', 'plan', 'build', 'test', 'review', 'document', 'verify', 'changes', 'commit')
  ),
  status       text NOT NULL CHECK (status IN ('pending', 'running', 'success', 'failed', 'skipped')),
  description  text,
  started_at   timestamptz,
  ended_at     timestamptz,
  accepted     boolean,
  reason       text,

  rev          bigint NOT NULL DEFAULT 0,
  archived     boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  attributes   jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS factory_phases_adw_seq ON factory_phases (adw_id, seq);

CREATE TABLE IF NOT EXISTS factory_events (
  id           text PRIMARY KEY,
  cursor       bigint GENERATED ALWAYS AS IDENTITY,
  adw_id       text NOT NULL,
  phase_id     text,
  type         text NOT NULL CHECK (
    type IN (
      'run_start', 'run_end', 'phase_start', 'phase_end', 'agent_start', 'agent_end',
      'tool_call', 'fix_attempt', 'gate', 'commit', 'log', 'error'
    )
  ),
  occurred_at  timestamptz NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  role         text,
  message      text,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS factory_events_adw_cursor   ON factory_events (adw_id, cursor);
CREATE INDEX IF NOT EXISTS factory_events_phase_cursor ON factory_events (phase_id, cursor)
  WHERE phase_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS factory_envelopes (
  -- minted by the client as `${phaseId}:${role}:${attempt}`, so a resend of the same attempt
  -- upserts rather than duplicating
  id           text PRIMARY KEY,
  adw_id       text NOT NULL,
  phase_id     text NOT NULL,
  role         text NOT NULL,
  attempt      integer NOT NULL DEFAULT 0,
  valid        boolean NOT NULL,
  raw          text,
  data         jsonb NOT NULL DEFAULT '{}'::jsonb,
  errors       jsonb,

  rev          bigint NOT NULL DEFAULT 0,
  archived     boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS factory_envelopes_phase ON factory_envelopes (phase_id, attempt);

CREATE TABLE IF NOT EXISTS factory_gate_results (
  -- minted by the client as `${phaseId}:gates:${attempt}`
  id           text PRIMARY KEY,
  adw_id       text NOT NULL,
  phase_id     text NOT NULL,
  attempt      integer NOT NULL DEFAULT 0,
  passed       boolean NOT NULL,
  -- array of {name, passed, message}; one row per gate run rather than one row per check, since
  -- gates always run together and are always read together
  checks       jsonb NOT NULL DEFAULT '[]'::jsonb,

  rev          bigint NOT NULL DEFAULT 0,
  archived     boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS factory_gate_results_phase ON factory_gate_results (phase_id, attempt);

CREATE TABLE IF NOT EXISTS factory_agent_sessions (
  -- minted by the client as `${adwId}:${role}`: one member per (run, role), reused across phases
  id           text PRIMARY KEY,
  adw_id       text NOT NULL,
  role         text NOT NULL,
  agent_id     text NOT NULL,
  ws_url       text,
  model        text,
  effort       text,
  acp_session_id text,
  status       text NOT NULL CHECK (status IN ('active', 'closed', 'error')),
  started_at   timestamptz,
  ended_at     timestamptz,

  rev          bigint NOT NULL DEFAULT 0,
  archived     boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  attributes   jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS factory_agent_sessions_adw ON factory_agent_sessions (adw_id);
