-- Exact usage: every calculation over the stored counts, defined once.
--
-- 012 says what each row's counts cover. These views turn that into what a turn itself used, so
-- nothing above them has to know how an agent reports:
--
--   observability_usage   one row per turn or agent turn, with its own counts
--   observability_spend   the same counted at the leaf: a turn keeps what its included children
--                         did not spend (rule 1 of 004, unchanged)
--
-- Rules, on top of 004's:
--
--   4. A `session_cumulative` row holds its context's running total. What its turn used is the
--      difference from the context's previous such row; a total that fell is a conversation that
--      started over and counts whole. The stored value is never changed.
--   5. `total_tokens` is worked out here from the parts, the same way for every agent: input +
--      output + cached reads + cached writes, plus thought tokens only where the agent counts
--      them beside its output. What the agent called its total is kept as
--      `reported_total_tokens`; agents disagree on what belongs in it (one counts cache reads and
--      writes, one only reads, one neither), so summing it compared nothing. A row with a total
--      and no parts keeps that total.
--   6. A `last_call` row is `partial`: its counts are the turn's last model call, so they are a
--      lower bound for the turn whenever it took more than one.
--   7. `model_ms` is the turn's duration without the time it waited on its owner's answers.
--      `output_tokens_per_second` is the turn's output over that time, from its first output of
--      any kind when that was recorded. The time includes the agent running its tools, so it is
--      how fast a turn produced output, not the model's raw speed. `first_chunk_ms` is no start
--      for it: the first chunk of the answer often comes last, after the thinking and the tools.
--      It is left null for a partial row, whose tokens are one call's and whose time is the
--      whole turn's.
--   8. Cost is only ever what an agent reported. A turn's cost is the sum of the cost deltas of
--      the snapshots taken during it (`observability_turn_costs`), and `cost_state` says which of
--      three things that is: `paid` (above zero), `zero` (a costed snapshot belongs to the turn
--      and they add up to nothing) or `unreported` (no costed snapshot belongs to it). Token sums
--      per state are how zero-cost tokens are counted.

CREATE FUNCTION observability_total_tokens(
  input bigint, output bigint, thought bigint, cached_read bigint, cached_write bigint,
  thought_in_output boolean, reported bigint
) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN input IS NULL AND output IS NULL AND cached_read IS NULL AND cached_write IS NULL
      THEN reported
    ELSE coalesce(input, 0) + coalesce(output, 0) + coalesce(cached_read, 0)
         + coalesce(cached_write, 0)
         + CASE WHEN thought_in_output IS FALSE THEN coalesce(thought, 0) ELSE 0 END
  END
$$;

-- The cache hit rate's denominator (006): input excludes the cache for every agent
CREATE FUNCTION observability_prompt_tokens(input bigint, cached_read bigint, cached_write bigint)
RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN input IS NULL AND cached_read IS NULL AND cached_write IS NULL THEN NULL
    ELSE coalesce(input, 0) + coalesce(cached_read, 0) + coalesce(cached_write, 0)
  END
$$;

-- Rule 4 for one count: what a running total grew by; null (not reported) stays null
CREATE FUNCTION observability_grown(current bigint, previous bigint, grew boolean)
RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN grew AND current IS NOT NULL
              THEN GREATEST(0, current - coalesce(previous, 0)) ELSE current END
$$;

-- The turn a snapshot was taken in, so a turn's cost can be added up (rule 8). A sender names it
-- in `attributes.turnId`. Most stored snapshots carry none, so the fallback is the sender's own
-- rule: the turn in flight when the snapshot was taken, else the last one finished before it,
-- which is the context's latest turn to have started by then.
CREATE OR REPLACE VIEW observability_context_cost_deltas AS
SELECT id, kind, occurred_at, parent_id, session_id, context_id, context_parent_id, context_kind,
       context_label, harness, agent_id, agent_name, vendor, model, effort, included_in_parent,
       context_used, context_size, cost_amount, cost_currency,
       CASE WHEN previous IS NULL OR cost_amount < previous THEN cost_amount
            ELSE cost_amount - previous END AS cost_delta,
       turn_id
FROM (
  SELECT e.*,
         coalesce(
           e.attributes->>'turnId',
           (SELECT t.id FROM observability_events t
             WHERE t.kind IN ('turn', 'agent_turn') AND t.context_id = e.context_id
               AND coalesce(t.started_at, t.occurred_at) <= e.occurred_at
             ORDER BY coalesce(t.started_at, t.occurred_at) DESC, t.id DESC
             LIMIT 1)
         ) AS turn_id,
         lag(e.cost_amount) OVER (
           PARTITION BY e.context_id, e.cost_currency ORDER BY e.occurred_at, e.id
         ) AS previous
  FROM observability_events e
  WHERE e.kind = 'context' AND e.cost_amount IS NOT NULL AND e.cost_currency IS NOT NULL
) costed;

CREATE OR REPLACE VIEW observability_cost_deltas AS
SELECT * FROM observability_context_cost_deltas WHERE NOT included_in_parent;

CREATE VIEW observability_turn_costs AS
SELECT turn_id, cost_currency, sum(cost_delta) AS cost_amount, count(*)::int AS snapshots
  FROM observability_context_cost_deltas
 WHERE turn_id IS NOT NULL
 GROUP BY turn_id, cost_currency;

DROP VIEW observability_spend;

CREATE VIEW observability_usage AS
WITH ordered AS (
  -- A running total is compared with the one before it in the same context; rows that reported
  -- nothing are kept out of that sequence
  SELECT e.*,
         lag(e.input_tokens)        OVER w AS p_input,
         lag(e.output_tokens)       OVER w AS p_output,
         lag(e.thought_tokens)      OVER w AS p_thought,
         lag(e.cached_read_tokens)  OVER w AS p_cached_read,
         lag(e.cached_write_tokens) OVER w AS p_cached_write,
         lag(e.total_tokens)        OVER w AS p_total
    FROM observability_events e
   WHERE e.kind IN ('turn', 'agent_turn')
  WINDOW w AS (PARTITION BY e.context_id, e.usage_scope, (e.total_tokens IS NOT NULL)
               ORDER BY e.occurred_at, e.id)
),
own AS (
  SELECT o.*,
         (o.usage_scope = 'session_cumulative' AND o.p_total IS NOT NULL
            AND o.total_tokens >= o.p_total
            AND coalesce(o.input_tokens, 0) >= coalesce(o.p_input, 0)) AS grew
    FROM ordered o
),
counted AS (
  SELECT id, kind, occurred_at, parent_id, session_id, context_id, context_parent_id, context_kind,
         context_label, harness, agent_id, agent_name, vendor, model, effort, included_in_parent,
         started_at, ended_at, duration_ms, first_chunk_ms, tool_calls, stop_reason, error,
         interrupted, attributes,
         observability_grown(input_tokens, p_input, grew)               AS input_tokens,
         observability_grown(output_tokens, p_output, grew)             AS output_tokens,
         observability_grown(thought_tokens, p_thought, grew)           AS thought_tokens,
         observability_grown(cached_read_tokens, p_cached_read, grew)   AS cached_read_tokens,
         observability_grown(cached_write_tokens, p_cached_write, grew) AS cached_write_tokens,
         observability_grown(total_tokens, p_total, grew)               AS reported_total_tokens,
         usage_scope, usage_source, thought_in_output, model_exact, model_calls,
         first_output_ms, permission_wait_ms, permission_requests,
         GREATEST(0, duration_ms - coalesce(permission_wait_ms, 0)) AS model_ms
    FROM own
),
turn_cost AS (
  SELECT turn_id, sum(snapshots) AS snapshots, sum(cost_amount) AS amount
    FROM observability_turn_costs
   GROUP BY turn_id
)
SELECT c.*,
       observability_total_tokens(c.input_tokens, c.output_tokens, c.thought_tokens,
                                  c.cached_read_tokens, c.cached_write_tokens,
                                  c.thought_in_output, c.reported_total_tokens) AS total_tokens,
       observability_prompt_tokens(c.input_tokens, c.cached_read_tokens, c.cached_write_tokens)
         AS prompt_tokens,
       c.usage_scope = 'last_call' AS partial,
       CASE WHEN t.snapshots IS NULL THEN 'unreported'
            WHEN t.amount > 0 THEN 'paid'
            ELSE 'zero' END AS cost_state,
       CASE WHEN c.usage_scope <> 'last_call' AND c.output_tokens IS NOT NULL
                 AND c.model_ms - coalesce(c.first_output_ms, 0) > 0
            THEN round(
              1000.0 * (c.output_tokens
                        + CASE WHEN c.thought_in_output IS FALSE THEN coalesce(c.thought_tokens, 0)
                               ELSE 0 END)
              / (c.model_ms - coalesce(c.first_output_ms, 0)), 2)
       END AS output_tokens_per_second
  FROM counted c
  LEFT JOIN turn_cost t ON t.turn_id = c.id;

-- Rule 1. Everything but the counts is the turn's own, straight from `observability_usage`.
CREATE VIEW observability_spend AS
WITH children AS (
  SELECT parent_id,
         sum(input_tokens)::bigint          AS input_tokens,
         sum(output_tokens)::bigint         AS output_tokens,
         sum(thought_tokens)::bigint        AS thought_tokens,
         sum(cached_read_tokens)::bigint    AS cached_read_tokens,
         sum(cached_write_tokens)::bigint   AS cached_write_tokens,
         sum(reported_total_tokens)::bigint AS reported_total_tokens
    FROM observability_usage
   WHERE kind = 'agent_turn' AND included_in_parent AND parent_id IS NOT NULL
   GROUP BY parent_id
),
leaf AS (
  SELECT u.id, u.kind, u.occurred_at, u.parent_id, u.session_id, u.context_id,
         u.context_parent_id, u.context_kind, u.context_label, u.harness, u.agent_id,
         u.agent_name, u.vendor, u.model, u.effort, u.included_in_parent,
         u.duration_ms, u.first_chunk_ms, u.tool_calls, u.stop_reason, u.error, u.interrupted,
         -- A turn keeps what its included children did not spend; null (not reported) stays null
         CASE WHEN u.kind = 'turn' AND u.input_tokens IS NOT NULL
              THEN GREATEST(0, u.input_tokens - coalesce(c.input_tokens, 0))
              ELSE u.input_tokens END AS input_tokens,
         CASE WHEN u.kind = 'turn' AND u.output_tokens IS NOT NULL
              THEN GREATEST(0, u.output_tokens - coalesce(c.output_tokens, 0))
              ELSE u.output_tokens END AS output_tokens,
         CASE WHEN u.kind = 'turn' AND u.thought_tokens IS NOT NULL
              THEN GREATEST(0, u.thought_tokens - coalesce(c.thought_tokens, 0))
              ELSE u.thought_tokens END AS thought_tokens,
         CASE WHEN u.kind = 'turn' AND u.cached_read_tokens IS NOT NULL
              THEN GREATEST(0, u.cached_read_tokens - coalesce(c.cached_read_tokens, 0))
              ELSE u.cached_read_tokens END AS cached_read_tokens,
         CASE WHEN u.kind = 'turn' AND u.cached_write_tokens IS NOT NULL
              THEN GREATEST(0, u.cached_write_tokens - coalesce(c.cached_write_tokens, 0))
              ELSE u.cached_write_tokens END AS cached_write_tokens,
         CASE WHEN u.kind = 'turn' AND u.reported_total_tokens IS NOT NULL
              THEN GREATEST(0, u.reported_total_tokens - coalesce(c.reported_total_tokens, 0))
              ELSE u.reported_total_tokens END AS reported_total_tokens,
         u.usage_scope, u.usage_source, u.thought_in_output, u.model_exact, u.model_calls,
         u.first_output_ms, u.permission_wait_ms, u.permission_requests, u.model_ms,
         u.partial, u.cost_state, u.output_tokens_per_second
    FROM observability_usage u
    LEFT JOIN children c ON u.kind = 'turn' AND c.parent_id = u.id
)
SELECT leaf.*,
       observability_total_tokens(input_tokens, output_tokens, thought_tokens, cached_read_tokens,
                                  cached_write_tokens, thought_in_output, reported_total_tokens)
         AS total_tokens,
       observability_prompt_tokens(input_tokens, cached_read_tokens, cached_write_tokens)
         AS prompt_tokens
  FROM leaf;
