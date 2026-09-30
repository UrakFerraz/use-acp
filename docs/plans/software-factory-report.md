# Software Factory re-port (upstream `example` branch) + stage-row waterfall view

## Context
The current TS port (`demo/software-factory-acp/`, commits 6af078f/38f51ec) was built from upstream `main` and differs from `disler/super-simple-software-factory@example`:
- It has 7 of the 12 ADWs.
- Loop shapes, commits and prompts drift from upstream.
- Tokens and cost are not tracked.
- The demo view doesn't resemble the upstream visualizer.

The trace is also broken:
- Phase-end rows null out `started_at`/`description` (the backend `upsertSql` does `col = EXCLUDED.col`).
- `owner` is never sent, so every bar lands on the "Engineer" lane.
- Run attributes are never written.
- Valid envelopes get attempt 0.
- Tool calls are drained after `ask()` with no real span.
- `permissions.enforce` checks out files that were already dirty.

Goal: a faithful Python→TS re-port of the example branch's factory (ADWs, agent team config, prompts, trace), and a rebuilt "Software Factory" view. Its centerpiece is a compact waterfall chart where **each stage is its own row**, time runs left→right, bars cascade down-right in the owner agent's color, and it fits the page with no horizontal scroll.

User decisions:
- Faithful re-port, keeping the sound ACP infrastructure.
- YAML roster config.
- **Skip** the Inkwell example app.
- Chart style: "stage rows, agent-colored".

Upstream reference: re-clone at implementation time into a temp dir (the earlier clone is gone): `git clone --branch example https://github.com/disler/super-simple-software-factory`. Key files:
- `adws/adw_*.py`
- `adws/adw_modules/{agents,runner,tracer,permissions,changes,gates,data_types}.py`
- `.claude/skills/sssf/templates/adws/adw_modules/quality.py` (the generic `run_tests`/`run_quality`; the root one has a naming bug)
- `adws/adw_data/prompt_engineering/**`
- `adws/adw_sssf_config/*.yaml`
- `.claude/skills/sssf/apps/visualizer/src/**` (SessionTrace.vue, PhaseDetail.vue, SessionCard.vue, lib/format.ts, lib/events.ts)

---

## A. Backend trace schema v2
**`backend/migrations/003_factory_v2.sql`** (new): drop and recreate the `factory_*` tables. The branch is unreleased, so existing trace data is dropped; state that in the PR. No FKs.

- **factory_runs**: `adw_id` pk, `adw_name`, `request`, `engineer`, `config_id`, `status` (running/success/fail/cancelled), `acp_session_id`, `workspace`, `error`, `started_at`, `ended_at`, `total_tokens`, `total_cost`, `rev`, `archived`, `updated_at`.
- **factory_phases**: `phase_id` pk (`{adw}_{seq:02}_{name}`, seq starts at 1), `adw_id`, `seq`, `name`, `kind` (engineer/agent/code), `owner`, `description`, `status` (queued/running/success/fail), `attempt`, `retries`, `error`, `started_at`, `ended_at`, `rev`.
- **factory_events** (insert-only): `event_id`, `cursor` identity, `adw_id`, `phase_id`, `parent_id`, `type` (the 10 upstream types: phase_start/end, agent_start/end, tool_call, handoff, gate_pass/fail, log, error), `name`, `payload`, `tokens`, `started_at`, `ended_at`, `received_at`.
- **factory_envelopes** (insert-only): `agent`, `output_type`, `payload`, `raw`, `valid`, `attempt`.
- **factory_gate_results** (insert-only): id `${phase}:${gate}:${attempt}`, `gate`, `passed`, `violations`, `checks [{item,ok,note}]`.
- **factory_agent_sessions**: pk (`adw_id`, `agent`); `coding_agent` (ACP agentId), `model`, `thinking`, `color`, `purpose`, `session_id`, `context_tokens`, `context_window`, `created_at`, `last_used_at`.
- **factory_prompts**: id `${phase_id}:${agent}`, `system`, `user`. Stored per phase, so fix phases keep their own `previous_envelope`.

**`backend/src/queries/factory.ts`**:
- Change `upsertSql` to take `{sticky}`. Sticky columns use `COALESCE(EXCLUDED.c, t.c)`:
  - phases: `seq, name, kind, owner, description, retries, started_at`
  - runs: `adw_name, request, engineer, config_id, acp_session_id, workspace, started_at`
- Dedupe the input with `DISTINCT ON (key) … ORDER BY rev DESC`. This fixes "cannot affect row a second time".
- Totals are absolute values guarded by `rev`.
- `getRunDetail` adds `usage {read, written}`, aggregated from `agent_end` payloads.
- `listRuns` embeds phases.
- New `getPrompts`.

**`contract.ts`**: rewrite the factory types:
- Unions: `FactoryPhaseKind`, `FactoryPhaseStatus`, `FactoryEventType`.
- `FactoryUsageBreakdown`, which keeps upstream's field names.
- `AgentStartPayload`, `AgentEndPayload`, `ToolCallPayload`, `GateCheck`.

**`routes/factory.ts`**: ingest accepts `prompts`. New route: `GET /factory/runs/:adwId/phases/:phaseId/prompts`.

**Tests** (`routes/factory.test.ts`):
- A phase-end without `started_at` preserves it.
- Duplicate ids in one batch are OK.
- A `rev` regression is ignored.
- Archive survives an upsert.
- Prompts round-trip.
- Usage aggregate.
- Cursor paging.

## B. Engine re-port (`demo/software-factory-acp/`)

**Keep:** `member-pool.ts`, `json-extract.ts`, `workspace-lock.ts`, `git.ts` (add `revParse` and a nothing-to-commit error to `commitPaths`), `demo/lib/session-log.ts`.

**Edit:** `demo/teams-acp/acp-member.ts` gains `lastCost` from `usage_update.cost`. Phase cost = cost after a send minus cost before it.

**New or rewritten modules**, mirroring upstream `adw_modules`:
1. **`config.ts`** (replaces `roster.ts`).
   - Schema (zod), using upstream keys: `defaults`, `observability`, `quality {test, lint, typecheck, build: argv[], timeout_seconds}`, `agents[]`. Each agent has `name, purpose, coding_agent, model, thinking, color, prompt_engineering{system,user}, harness_engineering, tools, writes`, plus `protected_files` and `data_dir: .factory`. `coding_agent` is an ACP agentId (claude/codex/opencode/agy).
   - `loadConfig`: `setdefault` merge; prompt paths resolve relative to the config file.
   - `validateConfig`: agent exists, agentId is known, model is in `model-allowlist.ts`, prompts exist.
   - `thinkingToEffort` maps the thinking level to effort via `demo/lib/model-effort.ts`.
   - `listConfigs(workspace)` lists the built-ins plus `<ws>/.factory/sssf.config.yaml`.
   - `yaml` is already a dependency.
   - Presets in **`configs/`**: `sssf.config.yaml` (upstream roster mapped onto ACP agents), `sssf.frontier.config.yaml`, and `sssf.claude.config.yaml` (all-claude; this replaces "claude-only").
   - Mapping: gemini→agy, gpt→codex, kimi→opencode, anthropic→claude. Colors are upstream's.
2. **`data-types.ts`** (replaces `envelopes.ts`):
   - Envelope schemas: `GenericOutput`, `PlanOutput`, `BuildOutput`, `ScoutOutput`, `ReviewOutput`, `DocumentOutput`, `ChangesOutput`, `VerifyOutput`.
   - `PhaseParams{name, kind, owner, description, retries=0}`.
   - Supporting types: `GateReport`, `QualityCheckResult{output_tail}`, `UsageBreakdown` (`addAcp(reply.usage, costDelta)`).
3. **`tracer.ts`** (rewrite):
   - Client-side coalescing per upsert key: `{...prev, ...defined(next)}`, max `rev`.
   - Flushes every 500 ms, and immediately on phase_end/agent_end/error.
   - Backoff and a bounded queue; `close()` flushes.
   - Optional `.factory/sessions/<adw>/events.jsonl` mirror.
4. **`runner.ts`** (rewrite of `runner.py`):
   - Seq starts at 1. The full phase row is written at start.
   - Phase status defaults to fail; success is earned.
   - `error` is truncated to 1000 chars.
   - `phase_start`/`phase_end` payloads carry `{kind, owner, description}`.
   - An engineer `ph.log({input})` sets `run.request`.
   - `addUsage` sends absolute totals.
   - `finish(accepted, reason)` emits the `not_accepted` error when appropriate. An abort sets the run to cancelled.
   - `engineerName()` comes from git `user.name`, falling back to `$USER`.
5. **`agents.ts`** (replaces `execute.ts`; port of `agents.execute`), in order:
   - Render prompts and save them to disk and to `tracer.prompt`.
   - Emit `agent_start` (full payload) and take a permissions snapshot.
   - Send with `firstMessage` on the member's first turn, then accumulate usage and cost.
   - JSON-fix budget = 2; invalid envelopes are recorded.
   - Gate loop `1..retries+1`: one gate row per gate plus `gate_pass`/`gate_fail`; exact upstream correction texts.
   - `permissions.enforce`: emit `permission_breach` on a breach, `paths_touched` otherwise.
   - Write the valid envelope and the agent-session row, then emit `handoff` and `agent_end{cost, usage, context}`.
   - **Live tool calls:** `member-events.ts` gets a `ToolCallTracker` that stamps start on `tool_call` and emits on a completed/failed `tool_call_update`. Events route to the agent's active phase with a real `started_at`/`ended_at`. Open spans are closed when `ask` resolves.
6. **`gates.ts`**:
   - `artifactsExist`, `filesNonEmpty`, `jsonParses`, `diffMatchesClaims`, `verdictConsistent` (upstream's 3 checks), `testsPass`.
   - Evidence notes such as "exists, 2.1KB".
7. **`permissions.ts`**: port upstream's `snapshot`/`permitted`/glob and **`rollBack` exactly**:
   - pre-dirty paths are left alone;
   - new untracked files are deleted;
   - newly modified tracked files are checked out.
8. **`quality.ts`**:
   - `runTests`, and `runQuality` (test, lint, typecheck, build; collects all failures).
   - `asEnvelope`, with `output_tail` of 4000 chars. Logs go to `.factory/sessions/<adw>/quality/`.
   - Commands come from `cfg.quality`, falling back to lockfile + package.json script detection. A missing command gives a skipped pass.
9. **`changes.ts`**: `resolveBase`, `capture` (writes `context_handoff/changes.diff`), `asEnvelope`. ADWs raise on an empty diff.
10. **`prompts/<role>/{system,user}.md`**: replace them with the **upstream files verbatim**.
    - Only the pi "## Subagents" paragraph in planner/scout becomes harness-neutral.
    - Keeps the `context_handoff` artifacts, `specs/<adw_id>_<slug>[_vN].md` and `app_docs/…`, and the no-overwrite rules.
    - `prompts.ts` keeps `render`/`firstMessage`.

**ADWs** (`adws/`, one file each, mirroring upstream control flow):
- prompt, scout, plan, build, build-review, build-test, document, plan-build, plan-build-test, plan-build-test-quality, quality, simple-sdlc.
- Every ADW starts with a `request` engineer phase and ends with `run.finish`.
- Upstream constants: `MAX_FIX_LOOPS=3`; `MAX_REVISION_LOOPS` is 3 in build_review and 2 in simple_sdlc.
- Upstream commit points: plan and build don't commit; plan_build commits once.
- Fix and revise keep the **original prompt**; the failure is passed as `previous`.
- `simple_sdlc` retests only if the build was revised AND approved, captures changes against the baseline sha, and makes three commits.
- `adws/helpers.ts` holds `commit`/`record`.
- `AdwFn = (env: AdwEnv, input: AdwInput) => Promise<boolean>`, where `AdwEnv` injects run, quality, changes and git for tests.
- Delete `steps.ts`.

**Catalog** (`adw-catalog.ts`, browser-safe):
- 12 ids.
- `PlannedPhase {name, kind, owner, optional?, certainAfter?}` holds the worst-case sequences.
- `remainingPlanned(planned, actualNames)` feeds both the ACP progress plan and the chart's ghost rows.
- **Drift guard** in `adws/catalog-conformance.test.ts`: run each ADW against a scripted fake run (all-green, tests-always-red, review-rejects, reject-then-approve). Assert:
  - all-green equals the non-optional plan;
  - every scenario is an ordered subsequence of the plan;
  - every planned name is reachable.

**ACP server** (`index.ts`, `progress.ts`):
- Config options: `adw` (all 12) and `config` (replaces `roster`; values from `listConfigs`).
- Slash commands per ADW with `--agent`, `--base` and `--config`. `--adw-id` join is deferred.
- The progress plan is the actual phases plus `remainingPlanned`.
- Rename roster→config in `demo/lib/factory-selection.ts`, `app-sidebar.tsx` and `acp-demo.tsx`.

**Delete:** `roster.ts(+test)`, `envelopes.ts`, `execute.ts`, `adws/steps.ts`, the old prompt texts.

**Deliberate deviation:** commits stay touched-path only (safer than upstream's `git add -A` in a user workspace), but raise on "nothing to commit" as upstream does.

## C. Frontend (demo)
**Routing** uses hash sub-routes like upstream: `#/factory`, `#/factory/<adw>`, `#/factory/<adw>/<phaseId>`.
- `demo/lib/factory-route.ts` provides `parseFactoryHash` and `factoryHash`.
- `demo/hooks/use-factory-route.ts` handles `hashchange` and `navigate`.
- In `acp-demo.tsx`, the hash drives `activeView` (the back button works). Leaving the view clears the hash.

**Pure libs** (`demo/lib/`, each with tests):
- `factory-format.ts`: `fmtDuration`, `fmtClock`, `fmtDate`, `fmtTokens`, `fmtCost`, `fmtOffset`, `axisTicks` (upstream step table).
- `factory-events.ts`: `EVENT_DOT_COLORS`, `parseToolCall`, `parseAgentStart`, `payloadOk`, `argsSummary`, `eventLabel`.
- `factory-palette.ts`: the **single** owner-color source.
  - Engineer is amber `#e8b64a`, code/quality is cyan `#5ad2dd`, git is slate `#94a3b8`, plus agent fallbacks.
  - Precedence: config/agent_session color, then agent_start color, then fallback.
  - Replaces the 3 duplicated `ROLE_COLORS`.
- `factory-models.ts`: agentId/model → label and avatar (reuse `agent-avatars.tsx`).
- `factory-view.ts`: trimmed to `gatesByPhase`, `envelopesByPhase`, `eventsByPhase`, `statusTone`.
- **`factory-waterfall.ts`**: `layoutWaterfall(input) → {rows, axis, nowPct, zonePct}`, with one row per phase in seq order and ghost rows appended. The algorithm:
  1. `t0` = min(run start, phase starts); `t1` = max(ends, starts). If the run is still running, `t1 = max(t1, now)`, so **a finished run never grows**. The span is at least 1s, and no data means no NaN.
  2. The request (first engineer phase) gets a fixed zone, `ZONE_PCT=12`.
  3. `origin` = earliest non-engineer start. `postSpan = t1 - origin`.
  4. Ghost space: `min(n*4%, 24%)`, only while running. `avail = 100 - zone - 0.4 - ghostZone`.
  5. Raw bars: `left = (start - origin)/postSpan*avail` and `width = (end - start)/…`, where `end` = `ended ?? now` while running.
  6. Upstream cascade:
     ```
     shift = 0, edge = 0
     for each bar:
       L = left + shift
       if L < edge: shift += edge - L, L = edge
       W = max(width, MIN_BLOCK_PCT = 3.5)
       shift += W - width
       edge = L + W
     ```
     Then `scale = avail / max(edge, avail)`. This gives no overlap, a readable floor, and always fits.
  7. Axis ticks and the now marker are placed through a piecewise-linear `timeToPct` over the bar anchors, so ticks stay truthful after padding (an improvement on upstream). Ticks inside the zone are dropped. Labels are offsets like 0s, 30s, 1m.
  8. Tool-call ticks sit at `clamp((t - start)/(end - start)*100, 1, 99)` within the bar.

**Components** (`demo/components/`):
- `software-factory-view.tsx` (rewrite): header (back, title, offline badge, this-chat/all toggle; fix the scope bug where no session shows all runs) plus a route switch.
- `factory-runs-grid.tsx` + `factory-run-card.tsx`:
  - The grid is `repeat(auto-fill, minmax(min(100%,26rem),1fr))`.
  - The card links to the run and shows `adw_id`, `adw_name`, the request (3-line clamp), a mini per-owner event-dot timeline (lazy via IntersectionObserver; polled only while running), StatusChip, PhaseDots, cost/runtime/tokens chips and an optimistic archive.
- `factory-chips.tsx`: `StatusChip`, `StatChip`, `PhaseDots`, built on the existing badge variants.
- `factory-run-page.tsx`: run strip (request, status, start, cost/runtime/tokens/read/written), then the waterfall card, then the phase detail when one is selected.
- **`factory-waterfall.tsx`**:
  - A `@container` grid `[minmax(8rem,13rem)_1fr]`. Under `@md` the label column collapses to seq + icon.
  - The label cell shows seq, stage name, an owner icon/avatar (`UserRound`, `SquareTerminal`, `GitCommitHorizontal`, or the agent avatar) and a muted model name.
  - Behind the rows sit a percentage-positioned track with gridlines and an axis header, a hatched request zone, and a dashed "now" line.
  - Bars:
    - Owner color via `--bar`: border plus a `color-mix` 22% fill. Code bars are striped.
    - Failed: destructive border and ✗. Running: pulse plus a width transition. Ghost: dashed and 50% opacity.
    - Duration inside the bar when wide enough, else just after it.
    - Tool ticks, red when not ok.
  - A shadcn Tooltip shows name, status, offset, duration, attempt/retries, tokens, cost and tool count.
  - Keyboard: listbox semantics; ↑/↓ moves, Enter toggles the phase route, Esc closes.
- `factory-phase-detail.tsx` (rewrite):
  - Header: name, status, runtime, owner/kind/attempt/retries tags, close. Error bar below it.
  - Layout: `lg:grid-cols-[2fr_3fr]`.
  - Left column, as `Collapsible` sections:
    - Request
    - Agent config
    - Description
    - Prompts (lazy; rendered via streamdown, or raw)
    - Gates (per attempt, then per gate, with ✓/✗ items, notes, violations)
    - Cost table ("—" when unknown)
    - Outputs (envelopes with JSON)
  - Right column: `factory-event-list.tsx` (clock, colored type, `eventLabel`, chips, expandable payload).
- No new shadcn components (collapsible, tooltip, badge, card and scroll-area are already there).
- **Delete:** `factory-phase-swimlane.tsx`, `factory-runs-list.tsx`, `factory-run-detail.tsx`.

**Hooks:**
- `use-factory-run.ts` (rewrite):
  - A 500 ms tick with an in-flight guard: fetch the detail, then page events with the cursor until `!hasMore`.
  - Refetch envelopes/gates only on first load or when new events include gate_pass/gate_fail/handoff/agent_end/phase_end/error.
  - Pause while `document.hidden`. When the run finishes, do a final drain, then stop.
  - Generation counter + AbortController.
- `use-factory-runs.ts`: 2s while any run is running, else 15s; pauses while hidden.
- `use-now.ts`: ticks only while active.
- `use-factory-prompts.ts`: on demand, cached.

## D. Verification
- **Unit tests** (vitest, colocated, `.js` imports, hand-rolled renderHook):
  - `factory-waterfall.test.ts`:
    - one row per phase, in seq order;
    - the request sits in the zone;
    - a zero-length commit phase gets the min width and pushes later bars;
    - no overlap (`left[i] ≥ left[i-1] + width[i-1]`), and everything fits within 100% − pad;
    - a finished run's layout doesn't change with `now`;
    - a running bar grows, with the now marker at its edge;
    - ghost rows appear only while running and respect `certainAfter`;
    - ticks are monotonic;
    - no NaN when empty.
  - format/events/palette/route tests.
  - Hook tests: cursor paging, trigger-based side-table refetch, stop-after-finish, pause-when-hidden.
  - Engine tests:
    - `config.test.ts`: presets validate, merge, errors.
    - Tracer coalescing.
    - Runner: seq from 1, fail-by-default, finish rules.
    - `agents.test.ts`: fix budget, gate retries, per-gate rows, usage/cost delta, live tool spans.
    - Permissions: roll-back leaves pre-dirty files alone.
    - Quality: `output_tail`, detection.
    - Changes: empty diff.
    - Catalog conformance, plus per-ADW flow tests (original prompt kept; `previous` carries `output_tail`).
  - Backend tests: run with `pnpm db:up` and `OBSERVABILITY_DATABASE_URL` set.
- **Commands:** `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`.
- **End to end:**
  1. Start the stack: `pnpm db:up`, `pnpm backend:dev`, the claude ACP bridge, the factory agent (`demo/lib/agents.ts` command), and `pnpm dev`.
  2. In a scratch git repo, pick config `sssf.claude` and run `/simple_sdlc "add a hello script"`.
  3. At `#/factory/<adw>`, confirm:
     - rows cascade down-right;
     - the running bar grows, and the now line and ghost rows show;
     - tool ticks arrive live;
     - the detail sections, including prompts, are filled;
     - tokens and cost show where the agent reports them.
  4. Force a failing test to see the test_i/fix_i rows.
  5. Reload a finished run: the chart is static and fits with no horizontal scroll at a narrow width.

## E. Commit sequence
1. `feat(backend)`: factory trace schema v2 (migration 003, contract, sticky/dedupe upserts, prompts route, tests).
2. `feat(factory)`: YAML config presets + shared palette (roster removed).
3. `feat(factory)`: engine core re-port (data-types, tracer, runner, agents, acp-member cost, gates, permissions, quality, changes, verbatim prompts).
4. `feat(factory)`: 12 ADWs + catalog conformance. Squash with 3 if needed to keep typecheck green.
5. `feat(factory)`: ACP server wiring + sidebar config picker.
6. `feat(demo)`: factory format/events/palette/waterfall libs.
7. `feat(demo)`: hash routes + polling hooks.
8. `feat(demo)`: runs grid, run page, stage-row waterfall, phase detail (old components removed).

## Risks
- **ACP usage reporting is uneven:** opencode may report none, codex may omit cache fields. The UI shows "—" rather than 0.
- **Tool spans** depend on agents sending a final `tool_call_update`; the fallback closes open spans when `ask` resolves.
- **No system-prompt parameter in ACP:** the system prompt is sent with the first user turn.
- **Quality commands run in the user's workspace:** argv arrays only, with timeouts.
