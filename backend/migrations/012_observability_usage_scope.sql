-- What a row's token counts cover.
--
-- Every sum so far took the `usage` on an agent's prompt response to be that turn's tokens.
-- Checked against each agent's own records, that holds for one agent in four:
--
--   claude    the whole turn                                   (its transcripts agree)
--   codex     the turn's last model call only                  (its rollout counters show more)
--   opencode  the turn's last model step only                  (its session database shows more)
--   agy       the conversation's running total, turn after turn, until its bridge was fixed
--
-- So each row now says which it is, in `usage_scope`:
--
--   turn                what the turn itself used
--   last_call           only the turn's last model call: a lower bound whenever it took several
--   session_cumulative  the context's running total at the end of the turn; what the turn used is
--                       the difference from the context's previous such row
--
-- Stored counts are never rewritten. Rows are marked, and `observability_spend` (migration 013)
-- reads the mark. A sender that reads the agent's own log and so knows the whole turn stores
-- `turn` with `usage_source = 'engine_log'`.
--
-- The rest is what a turn could say and had no column for:
--
--   model_exact          the model that answered ("claude-sonnet-5-5"), where `model` is what was
--                        picked ("sonnet")
--   model_calls          model calls the turn took
--   permission_wait_ms   how long the turn waited on its owner's answers, which `duration_ms`
--                        includes; permission_requests counts them
--   first_output_ms      time to the first output of any kind, thinking included;
--                        `first_chunk_ms` is to the first chunk of the answer
--   thought_in_output    whether `thought_tokens` are already inside `output_tokens` (codex, agy,
--                        claude) or beside them (opencode); null when unknown
--
-- The defaults by agent are mirrored by backend/src/dimensions.ts for new rows.

ALTER TABLE observability_events
  ADD COLUMN usage_scope text NOT NULL DEFAULT 'turn'
    CONSTRAINT observability_events_usage_scope_check
    CHECK (usage_scope IN ('turn', 'last_call', 'session_cumulative')),
  ADD COLUMN usage_source        text,
  ADD COLUMN model_exact         text,
  ADD COLUMN model_calls         integer,
  ADD COLUMN permission_wait_ms  integer,
  ADD COLUMN permission_requests integer,
  ADD COLUMN first_output_ms     integer,
  ADD COLUMN thought_in_output   boolean;

-- Agents Teams members are left out: their rows carry a made-up context id (session and member),
-- so one context can be several agy conversations and their totals cannot be told apart
UPDATE observability_events SET usage_scope = 'session_cumulative'
 WHERE agent_id = 'agy' AND kind IN ('turn', 'agent_turn') AND total_tokens IS NOT NULL
   AND NOT (harness = 'teams' AND kind = 'agent_turn');

UPDATE observability_events SET usage_scope = 'last_call'
 WHERE agent_id IN ('codex', 'opencode') AND kind IN ('turn', 'agent_turn')
   AND total_tokens IS NOT NULL;

UPDATE observability_events SET thought_in_output = CASE
  WHEN agent_id = 'opencode' THEN false
  WHEN agent_id IN ('claude', 'codex', 'agy', 'teams') THEN true
END
 WHERE kind IN ('turn', 'agent_turn');
