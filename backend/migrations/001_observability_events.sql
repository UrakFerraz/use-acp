-- One wide event table for every observability signal an ACP agent produces.
--
-- `kind` says which column groups a row fills in, and `attributes` holds anything specific to one
-- agent, so a new signal is a new `kind` or a new attribute rather than a new table.
--
--   turn      one finished prompt turn: timing for every agent, tokens for those that report them
--   context   a `usage_update` snapshot: context window occupancy and cumulative session cost
--   teammate  one Agents Teams member's share of a team turn (linked by parent_id)
--
-- Rules every query relies on:
--
--   1. Totals count kind = 'turn' only. A team turn's tokens already include its teammates', so
--      teammate rows are the breakdown of a turn and are never added on top of it.
--   2. A session's cost is its latest `context` row. ACP reports `cost` as cumulative for the
--      session, so it is never summed across the rows of one session. It is summed across
--      sessions, per currency, because adding USD to EUR means nothing.
--   3. `id` is minted by the client, so a retried upload is a no-op (ON CONFLICT DO NOTHING).
--
-- `attributes` carries: agentInfo (name and version from `initialize`), agy's runs and modelTurns,
-- a teammate's role and memberName, and the response `_meta` minus the usage breakdown.

CREATE TABLE IF NOT EXISTS observability_events (
  id                  text PRIMARY KEY,
  kind                text NOT NULL CHECK (kind IN ('turn', 'context', 'teammate')),
  occurred_at         timestamptz NOT NULL,
  received_at         timestamptz NOT NULL DEFAULT now(),
  -- teammate row -> its team turn. No foreign key: a batch may split the two across requests.
  parent_id           text,

  -- segmentation
  agent_id            text NOT NULL,
  agent_name          text,
  model               text,
  session_id          text NOT NULL,
  connection_url      text,

  -- tokens (turn, teammate)
  input_tokens        bigint,
  output_tokens       bigint,
  thought_tokens      bigint,
  cached_read_tokens  bigint,
  cached_write_tokens bigint,
  total_tokens        bigint,

  -- context window and cost (context)
  context_used        bigint,
  context_size        bigint,
  cost_amount         numeric(18, 8),
  cost_currency       text,

  -- timing and outcome (turn, teammate)
  started_at          timestamptz,
  ended_at            timestamptz,
  duration_ms         integer,
  first_chunk_ms      integer,
  tool_calls          integer,
  stop_reason         text,
  error               text,
  interrupted         boolean,

  attributes          jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS obs_session_time ON observability_events (session_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS obs_agent_time   ON observability_events (agent_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS obs_model_time   ON observability_events (model, occurred_at DESC);
CREATE INDEX IF NOT EXISTS obs_kind_time    ON observability_events (kind, occurred_at DESC);
CREATE INDEX IF NOT EXISTS obs_parent       ON observability_events (parent_id) WHERE parent_id IS NOT NULL;
