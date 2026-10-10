# High-fidelity observability: context scopes, spend dimensions and a Context Explorer

## Goal

Rebuild observability so it answers, per root session, **which context windows exist, who owns
each one, how full each one is over time, and what each one cost**. Sessions, harnesses (plain
agent, Agents Teams, Software Factory), coding agents, vendors, models, efforts, caches and costs
become separate dimensions. A multi-agent run (a team, a factory run) shows each of its context
windows separately instead of folding them into the one session. The dashboard and the chat's
usage sheet get refactored around a new reusable **Context Explorer** component.

Out of scope: new npm dependencies (charts are hand-rolled SVG), changes to the factory run page
(one optional hook-in is listed at the end), and authentication.

---

## 1. Review: what is wrong today

Verified against the code on `feat/factory` (commit 3abe160).

### Data model

1. **One context window per session.** `observability_events` has `session_id` and nothing else
   to say which window a snapshot belongs to (`backend/migrations/001_observability_events.sql`).
   Agents Teams members and Software Factory agents each run their **own ACP session and own
   context window** (`demo/teams-acp/acp-member.ts:54-95` keeps `sessionId`, `lastContext`,
   `lastCost` per member; `demo/software-factory-acp/member-pool.ts` keeps one member per agent
   for the whole run). None of those windows reach observability.
2. **Software Factory spend is not in observability at all.** The factory bridge's prompt
   response is a bare `{ stopReason }` (`demo/software-factory-acp/index.ts:503`); its agents'
   tokens, cost and context only go to `factory_*` tables via the tracer
   (`agents.ts:292-326`). The dashboard shows factory sessions with zero tokens.
3. **Teammate rows are thin.** `toObservabilityEvents` (`demo/lib/observability-events.ts:168-191`)
   writes a teammate's tokens only: no session id, no context, no cost, no cache-write tokens
   (`TokenTally` in `demo/teams-acp/turn-usage.ts` has no `cachedWriteTokens`), and the model
   is the static `MemberSpec.model`, not what the member actually ran on. No effort.
4. **No effort / thought level anywhere.** Records carry `model` only (`src/observability.ts`).
   agy encodes effort in the model id (`gemini-3.1-pro-high`, see `demo/lib/model-effort.ts`), so
   the same model at three efforts shows as three unrelated models.
5. **No harness or vendor dimension.** `agent_id` mixes harnesses (`teams`, `software-factory`)
   with coding agents (`claude`, `codex`, `agy`, `opencode`). There is no way to ask "Anthropic
   vs OpenAI vs Google" or "everything the factory spent".
6. **Context snapshots cannot be tied to turns.** `ContextRecord` has no turn id, so growth per
   turn and compaction (a sudden drop in `used`) cannot be shown.

### Reads

7. **Per-model totals are wrong for team turns.** `summarize` (`backend/src/queries/summary.ts`)
   totals `turn` rows only, so a team turn's tokens (supervisor + all members) are credited to the
   supervisor's model.
8. **Cost by model is approximate by design**: a session's whole cumulative cost goes to the
   model of its latest snapshot (`summary.ts` doc comment). A session that switched models, or a
   time-range filter, gets the wrong answer (the "latest cost in range" is the lifetime cost, not
   the cost incurred in range).
9. **Only the latest context snapshot is ever read.** `sessionRollups` does `DISTINCT ON
   (session_id)`; the stored series of `context` rows is never exposed, so no timeline exists.
10. **Cache efficiency is vendor-blind.** `globalMetrics` (`demo/lib/usage.ts:253-262`) computes
    `cachedRead / (input + cachedRead)`, correct for Anthropic (input excludes cache) but not for
    vendors whose `inputTokens` already includes cached tokens (OpenAI). Cache writes are ignored.
11. The API accepts `from`/`to` but the UI never exposes a time range. Filters are agent + model
    only.

### View

12. `demo/components/observability-dashboard.tsx` is an 850-line single component (header,
    filters, KPIs, two tables, inspector) with inline table markup; `observability-sheet.tsx`
    re-implements the same cards. "Peak Context" across all sessions is a meaningless KPI once
    windows are separate. "Reset Telemetry" is a primary header button for a tab-memory action.

What is right and must be kept: client-minted ids with `ON CONFLICT DO NOTHING`, the reporter's
queue/backoff/pagehide logic, "absent report is not zero" (null vs 0), per-currency cost sums,
the pending-row overlay, offline fallback to the tab's store, keyset pagination for turns.

---

## 2. Target model

| Concept | Meaning | Column |
|---|---|---|
| **Root session** | The ACP session the user chats in (what the sidebar lists) | `session_id` (unchanged meaning) |
| **Context** | One context window: an ACP session of *some* agent. The root session is itself a context. | `context_id` (new) |
| Context parent | The context that spawned it (a teammate's parent is the root session) | `context_parent_id` (new) |
| Context kind | `session` \| `teammate` \| `factory_agent` \| `subagent` | `context_kind` (new) |
| Context label | Human name: "Planner", "Researcher", or null for the root | `context_label` (new) |
| **Harness** | Who orchestrates: `direct` \| `teams` \| `software-factory` \| `custom` | `harness` (new) |
| Coding agent | The ACP agent that ran this row's context (`claude`, `codex`, `agy`, `opencode`, `teams`, …) | `agent_id` (unchanged) |
| **Vendor** | `anthropic` \| `openai` \| `google` \| null | `vendor` (new) |
| Model | Base model id, effort suffix stripped | `model` |
| **Effort** | Thought level: `low` \| `medium` \| `high` \| other agent value \| null | `effort` (new) |
| Spend inclusion | This row's tokens/cost are already inside its parent's figures | `included_in_parent boolean` (new) |

Row kinds become:

- `turn` — one finished prompt turn in a **root** session (unchanged).
- `agent_turn` — one prompt turn inside a **child** context (replaces `teammate`; existing
  teammate rows are migrated). `parent_id` links to the root `turn` when known (teams); null when
  not (factory).
- `context` — a `usage_update` snapshot of **any** context, keyed by `context_id`.

### The three accounting rules (replace the header comment in migration 001's spirit)

1. **Tokens are counted at the leaf.** A SQL view `observability_spend` yields one row per unit of
   spend: every `agent_turn`, plus every `turn` **minus** the tokens of its `included_in_parent`
   children (the residual is the root agent's own spend, e.g. the Teams supervisor). Summing the
   view for a session equals the old turn total plus spend that was never inside a turn
   (factory). Grouping the view by model/vendor/effort credits each member's tokens to its own
   model. `GREATEST(0, …)` guards the subtraction; a null parent total stays null (not reported).
2. **Cost is counted as deltas per context.** ACP cost is cumulative per ACP session, i.e. per
   context. A view `observability_cost_deltas` takes costed `context` rows with
   `lag(cost_amount) OVER (PARTITION BY context_id, cost_currency ORDER BY occurred_at, id)`;
   `delta = cost - prev`, and when `prev` is null or `cost < prev` (the agent reset), `delta =
   cost`. Rows with `included_in_parent = true` are excluded. Summing deltas in a time range is
   the cost incurred in that range; summing by model/effort attributes cost to the model that was
   active at that snapshot. Over all time it equals the old "latest per session" figure.
   Always per currency.
3. **Idempotent writes** — unchanged: client-minted ids, `ON CONFLICT (id) DO NOTHING`.

### Cache semantics

`prompt_tokens` (computed in `observability_spend`) is the denominator for cache hit rate:
`vendor = 'openai'` → `input_tokens` (input already includes cached reads); everything else →
`input_tokens + cached_read_tokens + cached_write_tokens`. Hit rate = `cached_read / prompt`.
This lives in the view only; the client never re-derives it. Mark the OpenAI branch with a
comment saying it is an assumption about codex-acp's mapping and is covered by one test.

> Superseded. The OpenAI branch was wrong and migration 006 removed it: input excludes the cache
> for every agent. See "6. Exact usage" at the end of this document.

---

## 3. Implementation stages

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` after every stage. Backend DB tests are gated by
`OBSERVABILITY_DATABASE_URL` (`describe.skipIf`); run `pnpm db:up` and export the URL from
`.env.local`/`.env.example.local` so they actually execute — **a skipped DB suite is not a pass**,
report it if the DB cannot be started.

### Stage 1 — Library (`src/`), additive only

`src/observability.ts`
- Add `effort: string | null` to `RecordBase`. Add `export function currentEffort(options)`:
  the `select` option whose `category === "thought_level"` → `currentValue`, else null.
- Add `turnId: string | null` to `ContextRecord`: the open turn's id at the time of the update,
  else the last finished turn's id, else null.

`src/hooks/use-acp-client.ts`
- Where `turnModels` is filled in `on_prompt_start` (~line 520), also record the effort
  (`turnEfforts: Map<SessionId, string | null>` on `LiveConnection`, set/cleared alongside
  `turnModels`). `emitTurnRecord` passes `effort`.
- The `usage_update` branch (~line 355) passes `effort: currentEffort(...)` and `turnId` computed
  from `useAcpStore.getState().turnTimings[sessionId]` (use `openTurnIndex` from
  `src/state/timing.ts`; fall back to the last element's id).
- Export `currentEffort` from `src/index.ts` next to `currentModel` (check how `currentModel` is
  exported and mirror it).

Tests: extend `src/__tests__/observability.test.ts` (currentEffort: category match, no option,
non-select) and the record-emission tests in `src/__tests__/use-acp-client.test.ts` (turn record
has `effort`; context record has `turnId` of the open turn). README line 85: mention `effort` and
the context record's `turnId`.

### Stage 2 — Schema and ingest (`backend/`)

New `backend/migrations/004_observability_contexts.sql` (the migrator applies files in sorted
order, `backend/src/db/migrate.ts:18`):
- `ALTER TABLE observability_events ADD COLUMN` `context_id text`, `context_parent_id text`,
  `context_kind text`, `context_label text`, `harness text`, `vendor text`, `effort text`,
  `included_in_parent boolean NOT NULL DEFAULT false`.
- Replace the kind CHECK: drop the existing constraint (look up its name:
  `observability_events_kind_check`), add `CHECK (kind IN ('turn','context','agent_turn'))` after
  the backfill; `context_kind IN ('session','teammate','factory_agent','subagent')`.
- Backfill, in this order:
  - teammate rows → `kind='agent_turn'`, `context_kind='teammate'`,
    `context_id = session_id || ':' || coalesce(attributes->>'role', agent_id)` (historic member
    session ids were never recorded; the synthetic id is stable per member), `context_parent_id =
    session_id`, `context_label = attributes->>'memberName'`, `included_in_parent = true`,
    `harness='teams'`.
  - all other rows → `context_id = session_id`, `context_kind='session'`.
  - `harness` for non-teammate rows: `teams`/`software-factory`/`custom` when `agent_id` is one of
    those, else `direct`.
  - `vendor` by model pattern, then by agent: `claude%`/`anthropic%`/`sonnet%`/`opus%`/`haiku%`
    → anthropic; `gpt%`/`o1%`/`o3%`/`o4%`/`codex%` → openai; `gemini%` → google; else by
    `agent_id`: claude→anthropic, codex→openai, agy→google; else null.
  - agy effort: `model ~ '-(low|medium|high)$'` → `effort` = suffix, `model` = prefix.
- `ALTER COLUMN context_id SET NOT NULL`, `context_kind SET NOT NULL`, `harness SET NOT NULL`.
- Indexes: `(context_id, occurred_at DESC)`, `(harness, occurred_at DESC)`,
  `(vendor, occurred_at DESC)`, `(context_parent_id) WHERE context_parent_id IS NOT NULL`.
- `CREATE VIEW observability_spend` and `CREATE VIEW observability_cost_deltas` per §2. Columns:
  every dimension column, the six token columns (residual for `turn`), `prompt_tokens`, `kind`,
  `id`, `occurred_at`, `session_id`, `context_id`, `duration_ms`, `tool_calls`, `error`.
- Top-of-file comment restating the three rules (replaces the rules in 001, which is left
  untouched as history).

New `backend/src/dimensions.ts` (pure, tested in `backend/src/dimensions.test.ts`):
- `vendorOf(model, agentId)`, `splitEffort(model) → { model, effort }`, `harnessOf(agentId)` —
  same rules as the SQL backfill. A test feeds the same fixture list to the TS functions and (in
  the DB suite) to rows inserted pre-004-style and migrated, asserting agreement.

`backend/src/routes/events.ts`
- `shared` gains `context_id`, `context_parent_id`, `context_kind` (enum), `context_label`,
  `harness`, `vendor`, `effort` (all `optionalText`/enum nullish), `included_in_parent`
  (boolean, default false).
- Discriminated union: `turn` (unchanged requirements), `context` (unchanged), `agent_turn`
  (requires `context_id`; `parent_id` optional), and **keep accepting `teammate`** for one release
  by normalising it to `agent_turn` + `included_in_parent: true` + `context_kind: 'teammate'`
  before insert (old tabs may still post it).
- Before insert, fill defaults per row: `context_id ??= session_id`, `context_kind ??= 'session'`,
  `harness ??= harnessOf(agent_id)`, `vendor ??= vendorOf(model, agent_id)`, and when `effort` is
  null apply `splitEffort` to `model`.
- Add the new columns to `COLUMNS`.

Tests: `backend/src/routes/events.test.ts` — legacy `teammate` normalised; defaults filled;
`agent_turn` without `context_id` rejected; explicit vendor not overwritten.
`backend/src/db/migrate.test.ts` — 004 applies on a DB holding 001-shaped rows and backfills them.

### Stage 3 — Reads (`backend/src/queries/`, `routes/observability.ts`, `contract.ts`)

`contract.ts`
- `GroupBy` = `"agent" | "model" | "session" | "harness" | "vendor" | "effort" | "context"`.
- `TokenTotals` gains `promptTokens`; add `cacheHitRate: number | null` (0-1) to summary groups,
  session rollups and context views.
- `SessionRollup` gains `harness`, `vendor`, `effort`, `contexts: number` (distinct context ids),
  `peakContextPercent: number | null` (max over each context's latest snapshot),
  `costsByCurrency: Record<string, number>` (keep `cost` = the single-currency case for the
  existing merge code, null when mixed).
- Rename `TeammateView` → `ChildTurnView` with `contextId`, `contextLabel`, `effort`, `vendor`,
  `costDelta` fields; `TurnView.teammates` → `children`. Update all imports.
- New `ContextScopeView`: `contextId, parentContextId, sessionId, kind, label, harness, agentId,
  agentName, vendor, model, effort, models: string[], efforts: string[], firstAt, lastAt, turns,
  ...TokenTotals, cacheHitRate, used, size, percent, peakUsed, compactions, costsByCurrency,
  includedInParent`.
- New `ContextPoint`: `at, kind: "snapshot" | "turn", turnId, used, size, costAmount,
  costCurrency, inputTokens, outputTokens, thoughtTokens, cachedReadTokens, cachedWriteTokens,
  totalTokens, durationMs, model, effort`.
- `ContextsResponse { contexts: ContextScopeView[] }`,
  `ContextTimelineResponse { contextId, points: ContextPoint[], nextCursor }`.
- `FiltersResponse` gains `harnesses`, `vendors`, `efforts` (string arrays).

`queries/common.ts`
- `filterSchema` gains `harness`, `vendor`, `effort`, `contextId`, `contextKind` (same
  `optional()` pattern). `buildWhere` adds the matching fragments.

`queries/summary.ts` — token/latency stats from `observability_spend` (latency percentiles from
`kind='turn'` rows only, as now — child turns have their own latency in the contexts view); cost
from `observability_cost_deltas` grouped by the same column. `GROUP_COLUMN`/`LABEL_COLUMN` gain
the new dimensions (`context` → `context_id` / `coalesce(context_label, context_id)`).

`queries/sessions.ts` — tokens from `observability_spend` grouped by `session_id`; latency still
from `turn` rows; `contexts`, `peakContextPercent` from latest snapshot per `context_id`
(`DISTINCT ON (context_id)`) grouped by session; costs from deltas. Keep the union-of-sources
behaviour (a session with only snapshots still appears).

New `queries/contexts.ts`
- `listContexts(db, filters, limit)`: one `ContextScopeView` per `context_id` matching filters
  (typical call: `sessionId=`). Spend from the view; `used/size` from latest snapshot; `peakUsed`
  max snapshot; `compactions` = count of consecutive snapshots in the same context where `used`
  fell by ≥ 20% of `size` (or ≥ 30% of previous `used` when `size` is 0) — compute with `lag()`;
  `models`/`efforts` via `array_agg(DISTINCT …)`. Contexts with only snapshots or only turns
  both appear.
- `contextTimeline(db, contextId, limit, cursor)`: snapshots + turn rows (`turn` or `agent_turn`)
  for that context, ascending by `(occurred_at, id)`, keyset-paginated like `listTurns` (reuse
  `encodeCursor`/`decodeCursor`), default limit 500, max 2000.

`routes/observability.ts` — `GET /observability/contexts` (filters + limit ≤ 500) and
`GET /observability/contexts/:contextId/timeline` (`limit`, `after`). `filters` endpoint returns
the new option lists.

`queries/turns.ts` — join children by `parent_id` where `kind='agent_turn'`, mapped to
`ChildTurnView`.

Tests (`backend/src/routes/observability.test.ts`, extend the existing fixture): a Teams turn of
1000 tokens on supervisor model A with members on models B (300, included) and C (200, included)
→ by-model totals A=500, B=300, C=200 and session total 1000; a factory session with two
`agent_turn` rows not included in any turn → counted once; cost deltas: context snapshots
0.10 → 0.25 (model X) → 0.40 (model Y) gives X=0.25, Y=0.15, total 0.40, and a `from` filter
after the first snapshot gives 0.30; a reset (0.40 → 0.05) adds 0.05; cache hit rate for an
anthropic row and an openai row; `listContexts` returns root + two children with correct
parent ids and a compaction counted once; timeline pagination returns ascending points without
gaps.

### Stage 4 — Emitters

`demo/lib/observability-events.ts`
- `ObservabilityEventRow` gets the new columns; `kind` is `"turn" | "context" | "agent_turn"`.
- Base row: `context_id = session_id`, `context_kind = 'session'`, `harness` from the agent id
  (`teams`, `software-factory`, `custom` else `direct`), `effort = record.effort`; if effort is
  null and the model has an effort suffix, split it (export `parseModelId` from
  `demo/lib/model-effort.ts` and reuse it). Leave `vendor` null — the backend derives it. Context
  records store `record.turnId` in `attributes.turnId`.
- Teams breakdown v2 (below): per member emit an `agent_turn` row
  (`id = ${turnId}:${memberId}`, `parent_id = turnId`, `context_id = member.sessionId ??
  ${sessionId}:${memberId}`, `context_parent_id = sessionId`, `context_kind='teammate'`,
  `context_label = member name`, `harness='teams'`, `included_in_parent=true`, model/effort from
  the breakdown, cached-write tokens) and, when the member reported a context, a `context` row
  (`id = ${turnId}:${memberId}:ctx`, same context fields, used/size/cost). Keep accepting v1
  breakdowns (no sessionId/context) — fall back to the synthetic context id.

`demo/teams-acp/turn-usage.ts` + `index.ts`
- `TokenTally` gains `cachedWriteTokens` (all tally readers, `addTally`, `toAcpUsage`).
- `UsageBreakdown.members[id]` becomes `{ ...TokenTally, sessionId?, model?, effort?, agentId?,
  context?: { used, size }, cost?: { amount, currency } }`. `TurnUsage.addMember` takes that
  metadata (last write wins for the non-token fields).
- In `onMemberSpend` (`index.ts:466`) pass the member's `sessionId`, `lastContext`, `lastCost`
  (AcpMember exposes them, `acp-member.ts:81-95`), the effective model/effort (from the
  `MemberSpec`, and prefer what the member actually applied if `AcpMember` records it — check
  `#applyPreferences`, add a getter if it knows the resolved model), and `agentId` via the member's
  ws URL. `lastCost` is USD unless the member saw another currency — also keep
  `update.cost.currency` in `AcpMember` (add `#lastCostCurrency`).
- Tests: `turn-usage.test.ts` (cachedWrite summed, metadata kept), `teams.test.ts` if it asserts
  the `_meta` shape.

Software Factory — new `demo/software-factory-acp/observability.ts`
- A small emitter over a dependency-free reporter. Move `createObservabilityReporter` out of
  `demo/lib/observability-api.ts` into new `demo/lib/observability-reporter.ts` (imports types
  only; `observability-api.ts` re-exports it so nothing else changes) so the Node bridge can
  import it with a `.ts` path; verify with `node demo/software-factory-acp/index.ts --help` (or
  however the bridge starts) that the import chain type-strips.
- Endpoint: `process.env.FACTORY_OBSERVABILITY_URL`, else derive from the tracer's API URL by
  replacing `/api/factory/ingest` with `/api/observability/events`.
- In `agents.ts` `send()` (after `spent.addTurn`), emit one `agent_turn` row: `id =
  ${adwId}:${phaseId}:${agent.name}:${n}` (n = per-phase send counter), `session_id =
  run.acpSessionId ?? factory:${adwId}`, `context_id = member.sessionId ?? ${adwId}:${agent.name}`,
  `context_parent_id = session_id`, `context_kind='factory_agent'`, `context_label = agent.name`,
  `harness='software-factory'`, `agent_id = agent.coding_agent`, `model = agent.model`, `effort =
  agent.thinking` (null when `off`), tokens from `reply.usage`, `duration_ms = reply.durationMs`,
  `tool_calls = reply.toolCalls.length`, `stop_reason`, `included_in_parent=false`, attributes
  `{ adwId, phaseId, attempt, purpose }`. Then, when `member.lastContext` is set, a `context` row
  with used/size and cumulative `member.lastCost` (currency USD). Flush on run end and on cancel.
- Inject the emitter through the run deps (as the tracer is) so `agents.test.ts` passes a fake and
  asserts the rows; add `demo/software-factory-acp/observability.test.ts` for the row builder.

Tests: `demo/lib/observability-events.test.ts` (base dimensions, agy effort split, v1 and v2
teams breakdowns, context turnId), `demo/lib/observability-api.test.ts` still green after the move.

### Stage 5 — Client pure logic (`demo/lib/`)

- `observability-api.ts`: `contexts(filters)`, `contextTimeline(contextId, { limit, after })`;
  `ObservabilityFilters` gains `harness`, `vendor`, `effort`, `contextId`.
- New `demo/lib/observability-context.ts` (fully unit-tested):
  - `buildContextTree(contexts)` → roots with nested children by `parentContextId` (orphans become
    roots), children ordered by `firstAt`.
  - `contextState(view)` → `"full" | "tokens-only" | "silent"` plus `level` via existing
    `contextLevel`; `size <= 0` never divides.
  - `detectCompactions(points)` — same threshold as the SQL, used for live points.
  - `downsample(points, maxPoints)` — bucket by time, keep each bucket's max `used` (so peaks and
    compaction drops survive); used by sparklines.
  - `footprintSeries(timelines)` — step function of Σ latest `used` across contexts over time:
    how many tokens are resident across all windows of a multi-agent run.
  - `overlayPendingContexts(contexts, pendingRows)` — apply undelivered `context`/`agent_turn`
    rows to the list (same philosophy as `overlayPending`), creating a context view for a child
    not yet in the database.
- `observability-merge.ts`: `overlayPending` keeps working with `agent_turn` rows — tokens of rows
  with `included_in_parent=false` are added to the session; included ones are skipped (they are
  inside their turn). `teammatesByTurn` → `childrenByTurn`. Update tests.
- `usage.ts`: `globalMetrics` takes `cacheHitRate`/`promptTokens` from server rollups when online;
  the offline fallback keeps the current formula but labels it (see §6). Drop `maxContextPercent`
  from the KPI in favour of `contextsNearLimit` (count of contexts at `critical`).
- New `demo/lib/observability-dimensions.ts`: display labels and colors for harness, vendor,
  effort, context kind (use the palette approach of `demo/lib/factory-palette.ts`); `effortRank`
  for ordering low < medium < high.

### Stage 6 — View refactor (`demo/components/observability/`)

Replace `observability-dashboard.tsx` with a folder; `acp-demo.tsx:1010` imports
`ObservabilityPage` from `@/components/observability/observability-page`. Every file stays under
~250 lines; tables use shared `DataTable`-style header/cell helpers in `table-parts.tsx` instead
of repeated `className` strings.

- `observability-page.tsx` — layout and state only: filters, selected session, selected context.
  Data from `useObservabilityHistory` (extended with the new filters and groupBy) and a new
  `useSessionContexts(sessionId)` hook (`demo/hooks/use-session-contexts.ts`: fetches
  `/contexts?sessionId=`, refetches on reporter save like `useObservabilityHistory`, overlays
  pending rows, offline → derive a single root context from the live store).
- `filter-bar.tsx` — time range (15m / 1h / 24h / 7d / all → `from`), harness, agent, vendor,
  model, effort; options from `/filters`; a "Clear" action; overflow menu (`dropdown-menu`) holding
  "Reset tab telemetry" (the existing AlertDialog) and "Refresh".
- `kpi-strip.tsx` — Spend (tokens, in/out/thought), Cost (per currency), Cache (hit rate, reads,
  writes), Contexts (total, near-limit count), Latency (median, p95, failures).
- `breakdown-table.tsx` — group by any `GroupBy`; columns: label (with dimension badge color),
  turns, tokens, share-of-total bar, cache hit %, cost, median/p95, failures.
- `sessions-table.tsx` — root sessions: title, harness badge, agent, model·effort, contexts chip
  (e.g. "4 windows"), peak context mini-gauge, tokens, cost, median turn; row click selects;
  "Open chat" kept.
- `session-detail.tsx` — tabs (`Contexts` default, `Turns`, `Spend`): Contexts → the Context
  Explorer; Turns → `turn-inspector.tsx` (moved `TurnInspectorRow`, children rows show context
  label, model·effort, tokens, cost delta; "Load older turns" kept); Spend → breakdown-table scoped
  to `sessionId` grouped by context / model / effort (switchable).
- `freshness.tsx` — moved as is (uses `demo/hooks/use-now.ts` instead of its own interval).

**Context Explorer** — `context-explorer.tsx` (+ `context-lane.tsx`, `context-gauge.tsx`,
`context-timeline-chart.tsx`, `context-sparkline.tsx`). Props:
`{ contexts: ContextScopeView[]; timelines?: Record<string, ContextPoint[]>; selectedContextId;
onSelectContext; variant: "full" | "compact" }`.
- **Lanes** (default): one row per context, indented by tree depth with a connector line. Each
  lane: kind icon, label (root = "Main session"), badges for harness · agent · vendor · model ·
  effort (models/efforts arrays shown as "+1" with tooltip when it switched), a `context-gauge`
  (used/size bar, ok/warn/critical color, peak tick mark, "no window reported" and "no usage
  reported" states instead of 0%), a sparkline of occupancy (downsampled to ~48 points) with
  compaction markers, tokens, cache hit %, cost, last activity ("12s ago" via `formatAgo`), and a
  pulsing dot when the context had activity in the last 10s.
- **Footprint header** (full variant, when > 1 context): stacked-area SVG of `footprintSeries`
  colored per context, answering "how much context is resident across the team right now and
  over time"; legend toggles contexts.
- **Selected context panel**: `context-timeline-chart.tsx` — SVG, x = time, area = `used`,
  dashed line = `size`, bars beneath = per-turn input (split cached-read / uncached) and output,
  vertical markers for compactions and model/effort switches; hover tooltip lists the point's
  numbers; keyboard focusable points (arrow keys move, `aria-label` per point). Loads the timeline
  lazily via `contextTimeline` with "Load older".
- Group switch in the explorer toolbar: `Tree` (default) / `By agent` / `By model` — the latter
  two regroup lanes with a subtotal row per group.
- `compact` variant (for the sheet): lanes without sparklines/badges beyond model·effort, no
  footprint chart, clicking a lane expands its mini timeline inline.
- Motion: respect `motion-safe:` like commit 5df9484; colors from existing CSS tokens
  (`bg-success`, `bg-warning`, `bg-destructive`) and `observability-dimensions.ts`.

### Stage 7 — Usage sheet

`demo/components/observability-sheet.tsx` becomes a thin wrapper: header + KPI mini-strip (context
%, tokens, cost, median turn) + `<ContextExplorer variant="compact">` fed by
`useSessionContexts(sessionId)` + the existing per-turn table (reuse `turn-inspector.tsx` in a
dense mode). The trigger badge shows the **root** context percent, and a "+N windows" suffix when
the session has child contexts. Delete the sheet's private `ContextWindowCard`, `CostCard`,
`LatencyCard`, `TokenTotalsCard`, `TurnBreakdownTable` once the replacements render the same
states (silent agent note, tokens-only, waiting). `chat-header.tsx` props stay as they are unless a
prop becomes unused (then remove it at the call site too).

### Stage 8 — Docs and cleanup

- Put the "Observability data model" (the three rules + the dimension table from §2) in the top
  comment of migration 004; `backend/` has no README, so do not create one.
- Remove dead exports (`TeammateView`, `teammatesByTurn`) after all references move.
- `pnpm lint`, `pnpm lint:ci`, `pnpm typecheck` (root and `pnpm --filter use-acp-backend
  typecheck`), `pnpm test`, backend tests with the DB up.

---

## 4. Verification

1. Unit/integration: all suites above green; backend DB suites actually ran (not skipped).
2. Migration on real data: with the dev DB holding existing rows, run
   `pnpm --filter use-acp-backend db:migrate`, then in `pnpm db:psql`:
   `SELECT kind, context_kind, harness, vendor, count(*) FROM observability_events GROUP BY 1,2,3,4;`
   — no `teammate` kind left, no null `context_id`/`harness`. Compare
   `SELECT sum(total_tokens) FROM observability_spend` with the pre-migration
   `SELECT sum(total_tokens) FROM observability_events WHERE kind='turn'` — equal (no factory rows
   existed before).
3. Live, via the `run` skill or manually (`pnpm backend:dev`, `pnpm dev`, bridges):
   - Claude Code session: one context lane, gauge and sparkline move each turn; cost appears.
   - agy session on a `-high` model: model shows without suffix, effort `high`; gauge says "no
     window reported".
   - Agents Teams prompt that uses two members: session shows 3 lanes (main + 2 teammates), each
     with its own model; by-model breakdown splits the tokens; session total equals the team
     turn's usage.
   - Software Factory run: factory agents appear as lanes under the factory session while the run
     is in progress (pending overlay), with context growth across phases and a non-zero cost.
   - Kill the backend: dashboard shows the offline badge and the tab's root contexts; sheet still
     works.
4. Screenshot the dashboard (sessions + Context Explorer full variant) and the sheet (compact
   variant) in light and dark mode.

## 5. Risks and decisions for the builder

- **codex-acp cache semantics** are assumed (inputs include cached reads). If the codex bridge's
  mapping is visible in `node_modules`, verify and adjust the view's CASE; keep the test.
- **Factory rows before the backend is up**: the reporter already queues and retries; the factory
  must not fail a run because observability is down (catch and log only).
- **Historic teammate context ids are synthetic**; do not try to join them to real member
  sessions.
- **Row volume**: `context` rows per member per turn roughly doubles row count for teams; indexes
  in 004 cover the new access paths. No retention policy is added here.
- Optional, only if time remains: embed `<ContextExplorer variant="compact">` in
  `demo/components/factory-run-page.tsx` filtered by the run's `acp_session_id`.

---

## 6. Exact usage (migrations 012 and 013)

A later review checked the stored rows against each agent's own records (Claude Code's
transcripts, Codex's rollout files, OpenCode's session database, the Antigravity CLI's step
events). The model above was sound; what the agents put in `usage` was not what it assumed.

### What each agent reports

| Agent | `usage` on the prompt response | Thought tokens | Reports a cost |
|---|---|---|---|
| Claude Code | the whole turn, for its main model | not reported (inside output) | yes, a running total |
| Codex | the turn's last model call only | inside output | no |
| OpenCode | the turn's last model step only | beside output | yes; `0` behind an unpriced gateway |
| Antigravity (agy) | the CLI gives the conversation's running total; the bridge now gives each turn's own, from its model steps | inside output | no |

Every agent reports input apart from its cache. What they call `totalTokens` differs (Claude
counts cache reads and writes in it, Codex and OpenCode only reads, agy neither), so it is
kept as reported and never summed.

### Columns added

`usage_scope` (`turn`, `last_call`, `session_cumulative`), `usage_source` (`acp`,
`engine_log`), `thought_in_output`, `model_exact`, `model_calls`, `first_output_ms`,
`permission_wait_ms`, `permission_requests`. A sender that says nothing gets the scope its agent
is known for (`backend/src/dimensions.ts`).

### Rules, continuing the three above

4. A `session_cumulative` row holds its context's running total; what its turn used is the
   difference from the context's previous such row, and a total that fell counts whole. Stored
   values are never rewritten.
5. `total_tokens` in the views is input + output + cache reads + cache writes, plus thought
   tokens only where the agent counts them beside its output. The agent's own figure is
   `reported_total_tokens`.
6. A `last_call` row is `partial`: a lower bound for its turn. The Newio connector reads the
   whole turn from the agent's own record (`demo/newio-connector/engine-usage.ts`) and stores it
   as `turn` with `usage_source = 'engine_log'`; the reported figure is kept in
   `attributes.reportedUsage`.
7. `model_ms` is a turn's duration without its wait on the owner's permission answers; latency
   percentiles are also given over it. `output_tokens_per_second` is output over that time from
   the first output, and includes the agent running its tools.
8. Cost is only what an agent reported. A turn's cost is the sum of the cost deltas of the
   snapshots taken during it (`observability_turn_costs`; a snapshot that names no turn belongs
   to the context's latest turn to have started by then). `cost_state` is `paid`, `zero` or
   `unreported`, and token sums are given per state.

`observability_usage` has one row per turn with its own counts under these rules;
`observability_spend` is the same counted at the leaf (rule 1).

A Claude Code turn's `_meta.quota.model_usage` names every model that spent tokens during it. The
turn's usage is the main model's alone, so each other model gets an `agent_turn` row of its own
(`context_kind = 'subagent'`, not included in its parent).

### Limits

- The browser path cannot read an agent's files, so its Codex and OpenCode rows stay `last_call`.
- A context's first `session_cumulative` row counts whole: what came before it was never stored.
- Agents Teams member rows from before member session ids were recorded are left as stored.
- A cost reset is recognised only when the running total falls. Claude Code's total was seen to
  carry on across a resumed session, so reopening a session is not taken as a reset.
- The agents' record formats are their own and can change; the readers then return nothing and
  the reported figure stands.

