-- Cache hit rate, corrected: `prompt_tokens` no longer special-cases OpenAI.
--
-- 004 assumed OpenAI's `input_tokens` already includes cached reads (an assumption about
-- codex-acp's mapping), so it used `input_tokens` alone as the denominator for vendor = 'openai'.
-- The rows codex-acp actually stored disprove it: total_tokens = input + output + cached reads
-- (37354 + 24 + 4480 = 41858; 9295 + 605 + 40320 = 50220), and cached reads exceeded input in one
-- of them, which would have been a hit rate over 100%. Input excludes the cache for every vendor, so
-- prompt = input + cached reads + cached writes for all of them. Nothing else in the view changes.

CREATE OR REPLACE VIEW observability_spend AS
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
         -- Every vendor reports input apart from its cache. For Anthropic that is the API's own
         -- accounting; for OpenAI (codex-acp) the stored rows show it too: total_tokens equals
         -- input + output + cached reads, and cached reads sometimes exceed input.
         ELSE coalesce(input_tokens, 0) + coalesce(cached_read_tokens, 0)
              + coalesce(cached_write_tokens, 0)
       END AS prompt_tokens
FROM leaf;
