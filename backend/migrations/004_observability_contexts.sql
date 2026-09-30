-- Observability data model, v2: context scopes and spend dimensions.
--
-- 001 assumed one context window per session. Agents Teams members and Software Factory agents
-- each run an ACP session of their own, with its own context window, model and cost, so every row
-- now says which window ("context") it belongs to and along which dimensions it is counted.
--
--   Concept        Meaning                                                      Column
--   root session   the ACP session the user chats in (what the sidebar lists)   session_id
--   context        one context window: an ACP session of some agent; the root   context_id
--                  session is itself a context
--   parent         the context that spawned it (a teammate's is the root)       context_parent_id
--   context kind   session | teammate | factory_agent | subagent                context_kind
--   label          human name ("Planner"), null for the root                    context_label
--   harness        who orchestrates: direct | teams | software-factory | custom harness
--   coding agent   the ACP agent that ran this row's context                    agent_id
--   vendor         anthropic | openai | google | null                           vendor
--   model          base model id, effort suffix stripped                        model
--   effort         thought level: low | medium | high | other | null            effort
--   inclusion      this row's tokens/cost are already inside its parent's       included_in_parent
--
-- Row kinds:
--
--   turn        one finished prompt turn in a root session
--   agent_turn  one prompt turn inside a child context (replaces `teammate`); parent_id links to
--               the root turn when known (teams), null when not (factory)
--   context     a `usage_update` snapshot of any context, keyed by context_id
--
-- Rules every query relies on (these replace the rules at the top of 001):
--
--   1. Tokens are counted at the leaf. `observability_spend` yields one row per unit of spend:
--      every `agent_turn`, plus every `turn` minus the tokens of its `included_in_parent`
--      children (the residual is the root agent's own spend, e.g. the Teams supervisor). Grouping
--      it by model/vendor/effort credits each member's tokens to its own model.
--   2. Cost is counted as deltas per context. ACP cost is cumulative per ACP session, i.e. per
--      context, so `observability_cost_deltas` differences consecutive `context` rows of one
--      context and currency (a drop means the agent reset, and counts the new value whole). Rows
--      included in their parent are left out. Summing deltas over a time range is the cost
--      incurred in that range. Always per currency.
--   3. `id` is minted by the client, so a retried upload is a no-op (ON CONFLICT DO NOTHING).
--
-- The backfill rules for harness, vendor and effort are mirrored by backend/src/dimensions.ts,
-- which the ingest route uses for new rows; a test keeps the two in agreement.

ALTER TABLE observability_events
  ADD COLUMN context_id         text,
  ADD COLUMN context_parent_id  text,
  ADD COLUMN context_kind       text,
  ADD COLUMN context_label      text,
  ADD COLUMN harness            text,
  ADD COLUMN vendor             text,
  ADD COLUMN effort             text,
  ADD COLUMN included_in_parent boolean NOT NULL DEFAULT false;

ALTER TABLE observability_events DROP CONSTRAINT observability_events_kind_check;

-- Historic member session ids were never recorded; the synthetic id is stable per member
UPDATE observability_events SET
  kind               = 'agent_turn',
  context_kind       = 'teammate',
  context_id         = session_id || ':' || coalesce(attributes->>'role', agent_id),
  context_parent_id  = session_id,
  context_label      = attributes->>'memberName',
  included_in_parent = true,
  harness            = 'teams'
WHERE kind = 'teammate';

UPDATE observability_events SET
  context_id   = session_id,
  context_kind = 'session',
  harness      = CASE WHEN agent_id IN ('teams', 'software-factory', 'custom') THEN agent_id
                      ELSE 'direct' END
WHERE context_id IS NULL;

-- Effort folded into the model id (agy: gemini-3.1-pro-high)
UPDATE observability_events SET
  effort = substring(model FROM '^.+-(low|medium|high)$'),
  model  = substring(model FROM '^(.+)-(?:low|medium|high)$')
WHERE effort IS NULL AND model ~ '^.+-(low|medium|high)$';

UPDATE observability_events SET vendor = CASE
  WHEN lower(model) LIKE 'claude%' OR lower(model) LIKE 'anthropic%' OR lower(model) LIKE 'sonnet%'
    OR lower(model) LIKE 'opus%' OR lower(model) LIKE 'haiku%' THEN 'anthropic'
  WHEN lower(model) LIKE 'gpt%' OR lower(model) LIKE 'o1%' OR lower(model) LIKE 'o3%'
    OR lower(model) LIKE 'o4%' OR lower(model) LIKE 'codex%' THEN 'openai'
  WHEN lower(model) LIKE 'gemini%' THEN 'google'
  WHEN agent_id = 'claude' THEN 'anthropic'
  WHEN agent_id = 'codex' THEN 'openai'
  WHEN agent_id = 'agy' THEN 'google'
END
WHERE vendor IS NULL;

ALTER TABLE observability_events
  ADD CONSTRAINT observability_events_kind_check
    CHECK (kind IN ('turn', 'context', 'agent_turn')),
  ADD CONSTRAINT observability_events_context_kind_check
    CHECK (context_kind IN ('session', 'teammate', 'factory_agent', 'subagent')),
  ALTER COLUMN context_id SET NOT NULL,
  ALTER COLUMN context_kind SET NOT NULL,
  ALTER COLUMN harness SET NOT NULL;

CREATE INDEX obs_context_time ON observability_events (context_id, occurred_at DESC);
CREATE INDEX obs_harness_time ON observability_events (harness, occurred_at DESC);
CREATE INDEX obs_vendor_time  ON observability_events (vendor, occurred_at DESC);
CREATE INDEX obs_context_parent ON observability_events (context_parent_id)
  WHERE context_parent_id IS NOT NULL;

-- Rule 1. `prompt_tokens` is the cache hit rate's denominator.
CREATE VIEW observability_spend AS
WITH children AS (
  SELECT parent_id,
         sum(input_tokens)        AS input_tokens,
         sum(output_tokens)       AS output_tokens,
         sum(thought_tokens)      AS thought_tokens,
         sum(cached_read_tokens)  AS cached_read_tokens,
         sum(cached_write_tokens) AS cached_write_tokens,
         sum(total_tokens)        AS total_tokens
  FROM observability_events
  WHERE kind = 'agent_turn' AND included_in_parent AND parent_id IS NOT NULL
  GROUP BY parent_id
),
leaf AS (
  SELECT e.id, e.kind, e.occurred_at, e.parent_id, e.session_id, e.context_id,
         e.context_parent_id, e.context_kind, e.context_label, e.harness, e.agent_id,
         e.agent_name, e.vendor, e.model, e.effort, e.included_in_parent,
         e.duration_ms, e.first_chunk_ms, e.tool_calls, e.stop_reason, e.error, e.interrupted,
         -- A turn keeps what its included children did not spend; null (not reported) stays null
         CASE WHEN e.kind = 'turn' AND e.input_tokens IS NOT NULL
              THEN GREATEST(0, e.input_tokens - coalesce(c.input_tokens, 0))
              ELSE e.input_tokens END AS input_tokens,
         CASE WHEN e.kind = 'turn' AND e.output_tokens IS NOT NULL
              THEN GREATEST(0, e.output_tokens - coalesce(c.output_tokens, 0))
              ELSE e.output_tokens END AS output_tokens,
         CASE WHEN e.kind = 'turn' AND e.thought_tokens IS NOT NULL
              THEN GREATEST(0, e.thought_tokens - coalesce(c.thought_tokens, 0))
              ELSE e.thought_tokens END AS thought_tokens,
         CASE WHEN e.kind = 'turn' AND e.cached_read_tokens IS NOT NULL
              THEN GREATEST(0, e.cached_read_tokens - coalesce(c.cached_read_tokens, 0))
              ELSE e.cached_read_tokens END AS cached_read_tokens,
         CASE WHEN e.kind = 'turn' AND e.cached_write_tokens IS NOT NULL
              THEN GREATEST(0, e.cached_write_tokens - coalesce(c.cached_write_tokens, 0))
              ELSE e.cached_write_tokens END AS cached_write_tokens,
         CASE WHEN e.kind = 'turn' AND e.total_tokens IS NOT NULL
              THEN GREATEST(0, e.total_tokens - coalesce(c.total_tokens, 0))
              ELSE e.total_tokens END AS total_tokens
  FROM observability_events e
  LEFT JOIN children c ON e.kind = 'turn' AND c.parent_id = e.id
  WHERE e.kind IN ('turn', 'agent_turn')
)
SELECT leaf.*,
       CASE
         WHEN input_tokens IS NULL AND cached_read_tokens IS NULL AND cached_write_tokens IS NULL
           THEN NULL
         -- Assumption about codex-acp's mapping: OpenAI's input already includes cached reads.
         -- Covered by a test in routes/observability.test.ts.
         WHEN vendor = 'openai' THEN input_tokens
         ELSE coalesce(input_tokens, 0) + coalesce(cached_read_tokens, 0)
              + coalesce(cached_write_tokens, 0)
       END AS prompt_tokens
FROM leaf;

-- Rule 2. Filter on occurred_at outside the view: the window runs over the whole context first.
CREATE VIEW observability_cost_deltas AS
SELECT id, kind, occurred_at, parent_id, session_id, context_id, context_parent_id, context_kind,
       context_label, harness, agent_id, agent_name, vendor, model, effort, included_in_parent,
       context_used, context_size, cost_amount, cost_currency,
       CASE WHEN previous IS NULL OR cost_amount < previous THEN cost_amount
            ELSE cost_amount - previous END AS cost_delta
FROM (
  SELECT e.*,
         lag(e.cost_amount) OVER (
           PARTITION BY e.context_id, e.cost_currency ORDER BY e.occurred_at, e.id
         ) AS previous
  FROM observability_events e
  WHERE e.kind = 'context' AND e.cost_amount IS NOT NULL AND e.cost_currency IS NOT NULL
    AND NOT e.included_in_parent
) costed;
