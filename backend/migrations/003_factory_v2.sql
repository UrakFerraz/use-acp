-- Software Factory trace, v2: reshaped to match super-simple-software-factory's own trace
-- (adws/adw_modules/tracer.py on its `example` branch), which the factory agent now ports
-- faithfully. 002's shape (per-step kinds, merged gate rows, no owner/usage) does not map onto
-- it, and the feature is unreleased, so this drops the v1 tables rather than migrating rows.
--
-- Rules every query and the ingest route rely on (unchanged from 002):
--
--   1. No foreign keys: a batch may split a run's rows across requests, and a row may arrive
--      before the row it "belongs to" (an event before its phase).
--   2. Append-only tables (`factory_events`, `factory_envelopes`, `factory_gate_results`) use a
--      client-minted id and ON CONFLICT DO NOTHING, so a retried batch is a no-op. `cursor` is a
--      server-assigned identity, so polling `cursor > $after` sees rows in arrival order.
--   3. Upsertable tables (`factory_runs`, `factory_phases`, `factory_agent_sessions`,
--      `factory_prompts`) carry `rev`: an upsert only applies `WHERE rev <= EXCLUDED.rev`, a key
--      absent from the row (NULL) leaves the stored column unchanged, and `archived` is never
--      written by an upsert, so archiving (its own endpoint) survives later state. Their non-key
--      columns are nullable on purpose: Postgres checks NOT NULL on the proposed row before
--      ON CONFLICT, so a partial row (a phase end that only says `status`) would otherwise be
--      rejected instead of merged. Reads fill the defaults.

DROP TABLE IF EXISTS factory_runs;
DROP TABLE IF EXISTS factory_phases;
DROP TABLE IF EXISTS factory_events;
DROP TABLE IF EXISTS factory_envelopes;
DROP TABLE IF EXISTS factory_gate_results;
DROP TABLE IF EXISTS factory_agent_sessions;

-- One ADW run (upstream: `sessions`).
CREATE TABLE factory_runs (
  adw_id         text PRIMARY KEY,
  -- the ADW(s) run, e.g. "adw_simple_sdlc"
  adw_name       text,
  -- the engineer's request, truncated to 500 chars like upstream
  request        text,
  engineer       text,
  -- which sssf config (roster) preset the run used
  config_id      text,
  status         text CHECK (status IN ('running', 'success', 'fail', 'cancelled')),
  -- the ACP session (in the factory agent) this run was started from, for the "this chat" filter
  acp_session_id text,
  workspace      text,
  error          text,
  -- first write wins (the ingest fills now() when the first row lacks it)
  started_at     timestamptz,
  ended_at       timestamptz,
  -- absolute running totals, resent as they grow (guarded by rev), never incremented server-side
  total_tokens   bigint,
  total_cost     double precision,

  rev            bigint NOT NULL DEFAULT 0,
  archived       boolean NOT NULL DEFAULT false,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX factory_runs_started ON factory_runs (started_at DESC);
CREATE INDEX factory_runs_session ON factory_runs (acp_session_id) WHERE acp_session_id IS NOT NULL;

-- One phase of a run: a timed, typed step (upstream: `phases`).
CREATE TABLE factory_phases (
  -- `${adwId}_${seq:02}_${name}`, seq from 1
  phase_id       text PRIMARY KEY,
  adw_id         text NOT NULL,
  seq            integer,
  name           text,
  -- engineer: the human's request; agent: a coding-agent turn; code: deterministic work (git, tests)
  kind           text CHECK (kind IN ('engineer', 'agent', 'code')),
  -- the engineer's name, the agent name (planner, builder, ...) or the code owner (git, quality)
  owner          text,
  description    text,
  status         text CHECK (status IN ('queued', 'running', 'success', 'fail')),
  attempt        integer,
  retries        integer,
  error          text,
  started_at     timestamptz,
  ended_at       timestamptz,

  rev            bigint NOT NULL DEFAULT 0,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX factory_phases_adw_seq ON factory_phases (adw_id, seq);

CREATE TABLE factory_events (
  event_id       text PRIMARY KEY,
  cursor         bigint GENERATED ALWAYS AS IDENTITY,
  adw_id         text NOT NULL,
  phase_id       text,
  parent_id      text,
  type           text NOT NULL CHECK (
    type IN (
      'phase_start', 'phase_end', 'agent_start', 'agent_end', 'tool_call', 'handoff',
      'gate_pass', 'gate_fail', 'log', 'error'
    )
  ),
  name           text,
  payload        jsonb NOT NULL DEFAULT '{}'::jsonb,
  tokens         integer,
  -- when it happened; a tool_call also carries its real end
  started_at     timestamptz NOT NULL,
  ended_at       timestamptz,
  received_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX factory_events_adw_cursor ON factory_events (adw_id, cursor);

-- Every envelope an agent produced, valid or not, per attempt.
CREATE TABLE factory_envelopes (
  envelope_id    text PRIMARY KEY,
  adw_id         text NOT NULL,
  phase_id       text NOT NULL,
  agent          text NOT NULL,
  output_type    text NOT NULL,
  payload        jsonb,
  -- the agent's raw reply tail, kept for invalid envelopes
  raw            text,
  valid          boolean NOT NULL,
  attempt        integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX factory_envelopes_adw ON factory_envelopes (adw_id, created_at);

-- One row per gate per attempt: the verdict and the evidence behind it.
CREATE TABLE factory_gate_results (
  -- `${phaseId}:${gate}:${attempt}`
  id             text PRIMARY KEY,
  adw_id         text NOT NULL,
  phase_id       text NOT NULL,
  attempt        integer NOT NULL DEFAULT 1,
  gate           text NOT NULL,
  passed         boolean NOT NULL,
  violations     jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- [{item, ok, note}]: WHAT the gate verified
  checks         jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX factory_gate_results_adw ON factory_gate_results (adw_id, created_at);

-- One row per (run, agent): the source of truth for an agent's label, color and context.
CREATE TABLE factory_agent_sessions (
  adw_id         text NOT NULL,
  agent          text NOT NULL,
  -- the ACP agent that ran it (claude, codex, opencode, agy)
  coding_agent   text,
  model          text,
  thinking       text,
  color          text,
  purpose        text,
  session_id     text,
  -- window occupancy after the agent's last turn, and the ceiling (0 = unknown)
  context_tokens integer,
  context_window integer,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz,

  rev            bigint NOT NULL DEFAULT 0,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (adw_id, agent)
);

-- The compiled system/user prompts of one agent call, per phase (upstream keeps only the last
-- per agent on disk; a fix phase's prompt carries a different previous envelope, so keep each).
CREATE TABLE factory_prompts (
  -- `${phaseId}:${agent}`
  id             text PRIMARY KEY,
  adw_id         text NOT NULL,
  phase_id       text NOT NULL,
  agent          text NOT NULL,
  system_prompt  text,
  user_prompt    text,

  rev            bigint NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX factory_prompts_phase ON factory_prompts (phase_id);
