-- Cost deltas for every context, including those whose spend is already inside their parent's
-- (Agents Teams members). Rule 2 of 004 is unchanged: totals read `observability_cost_deltas`,
-- which leaves those contexts out so nothing is counted twice. Reads about one context (the
-- Context Explorer's lanes, a team turn's member rows) read this view, so a teammate still shows
-- what it cost on its own.

CREATE VIEW observability_context_cost_deltas AS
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
) costed;

CREATE OR REPLACE VIEW observability_cost_deltas AS
SELECT * FROM observability_context_cost_deltas WHERE NOT included_in_parent;
