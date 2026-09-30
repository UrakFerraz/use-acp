# Resume: high-fidelity context observability (session a0a953d2, interrupted in Stage 1)

## What "resume" means here

Session `a0a953d2` planned the observability rebuild in
`specs/a0a953d2_high-fidelity-observability.md` (the **authoritative spec**; read it in full,
all section/stage references below point into it). Its builder crashed mid-Stage 1 with
`ACP connection closed` (`.factory/sessions/a0a953d2/events.jsonl`, last events). This plan
finishes that work from where it stopped. It does not change the design. Where this plan and
the spec disagree about *what to build*, the spec wins. This plan only records *what is already
done*.

## State on disk (verified 2026-09-30, branch `feat/factory`, HEAD 3abe160)

Uncommitted, and correct against spec Stage 1 (keep it and do not redo it):

- `src/observability.ts`: `RecordBase.effort: string | null` (with doc comment),
  `ContextRecord.turnId: string | null`, and `export function currentEffort(options)` (a select
  option with `category === "thought_level"` gives `currentValue`, else null).
- `src/hooks/use-acp-client.ts`: `LiveConnection.turnEfforts` map, created with the entry, set
  next to `turnModels` in `on_prompt_start`, deleted next to it after the turn record, and passed
  as `effort` in `emitTurnRecord`. The `usage_update` branch emits `effort: currentEffort(...)`
  and `turnId` (the open turn via `openTurnIndex`, else the last timing, else null).
- `src/index.ts`: `export { currentEffort, currentModel } from "./observability.js";`
- `pnpm typecheck` exits 0 with these edits.

Not done:

- Stage 1 tests and the README line (details below).
- Stages 2–8 have not started: there is no `backend/migrations/004_*`, no
  `backend/src/dimensions.ts`, no `demo/components/observability/`, and
  `demo/lib/observability-events.ts` has no `effort`/`turnId` handling.

`specs/` is untracked and holds the a0a953d2 spec. Commit it along with the Stage 1 work.

## Step 0: sanity check (before touching anything)

1. `git diff --stat` must show only the three `src/` files above. If it shows more, the crashed
   builder wrote something else: inspect it before continuing.
2. Run `pnpm lint`, `pnpm typecheck` and `pnpm test`, and record the baseline. Existing tests that
   build `TurnRecord`/`ContextRecord` literals (in `src/__tests__/` or `demo/lib/*.test.ts`) may
   now fail typecheck/tests for missing `effort`/`turnId`. Fix those fixtures by adding the fields
   and nothing else.

## Step 1: finish Stage 1

- `src/__tests__/observability.test.ts`: a `describe("currentEffort")` next to the
  `currentModel` block. It uses the file's existing `select(id, value, category?)` helper. Cases:
  the category match returns the value even when a model option is also present; no
  `thought_level` option → null; `null`/`undefined` options → null; a non-select option with
  category `thought_level` → null (build it the way the file builds non-select options, or with an
  inline literal typed `SessionConfigOption`).
- `src/__tests__/use-acp-client.test.ts`: find the existing tests that assert emitted `turn` and
  `context` records (search `onObservabilityRecord` / `kind: "context"`). Extend them:
  (a) a session whose config options include a `thought_level` select → the turn record has
  `effort` equal to it, and switching the option mid-turn does not relabel it (mirror the existing
  model test if there is one); (b) a `usage_update` during an open turn → the context record's
  `turnId` equals that turn's timing id; one after the turn ends → the last turn's id; before any
  turn → null.
- `README.md` line 85 (the `onObservabilityRecord` bullet): after "...the model the turn started
  on (`null` when the agent exposes no model option)", add that records also carry `effort` (the
  session's `thought_level` option, `null` when none; `currentEffort` is exported alongside
  `currentModel`), and that each `context` record carries `turnId` (the turn in flight, else the
  last finished one, else `null`).
- Run `pnpm lint`, `pnpm typecheck` and `pnpm test`. All must be green.
- Commit: `feat(observability): record effort on every record and the turn behind each context snapshot`
  (include `specs/`).

## Steps 2–8: follow the spec as written

Carry out spec §3 Stages 2 → 8 in order, with its tests, and then spec §4 Verification. After each
stage, run `pnpm lint`, `pnpm typecheck` (and `pnpm --filter use-acp-backend typecheck` once the
backend is touched) and `pnpm test`, then commit that stage alone. With a builder that can crash
mid-run, committing one stage at a time keeps the next resume cheap. Suggested subjects:

2. `feat(backend): context scopes, harness/vendor/effort dimensions and spend views (migration 004)`
3. `feat(backend): context-aware summary, sessions, contexts and timeline reads`
4. `feat(demo): emit context-scoped rows from Teams members and Software Factory agents`
5. `feat(demo): client logic for context trees, timelines and pending overlays`
6. `refactor(demo): split the observability dashboard and add the Context Explorer`
7. `refactor(demo): rebuild the usage sheet on the compact Context Explorer`
8. `chore(observability): drop teammate-era exports and document the data model`

Hard constraints from the spec (repeated because they are easy to miss):

- Backend DB suites skip without `OBSERVABILITY_DATABASE_URL`. Run `pnpm db:up`, export the URL
  from `.env.local`/`.env.example.local`, and make sure they **ran**. If the DB cannot start, say so
  in the report. A skipped suite is not a pass.
- Keep accepting legacy `teammate` rows at ingest (normalise them to `agent_turn` +
  `included_in_parent` + `context_kind='teammate'`). Migration 004 converts stored ones.
- Every token/cost read goes through the `observability_spend` and `observability_cost_deltas`
  views, never through raw sums.
- `vendorOf`/`splitEffort`/`harnessOf` in `backend/src/dimensions.ts` must match the SQL backfill
  rule for rule (the agreement test is required).
- Before the factory bridge imports the reporter, move it to the dependency-free
  `demo/lib/observability-reporter.ts` (and re-export it from `observability-api.ts`). Check that
  the Node bridge still starts under type stripping.
- Factory observability failures are caught and logged. They never fail a run.
- No new npm dependencies (the charts are hand-rolled SVG). Components stay under about 250 lines
  each, and animations use `motion-safe:`.
- The OpenAI cache-semantics branch is an assumption. Keep its comment and its test.

## If the run is interrupted again

Every finished stage is a commit, so the next planner can read `git log` together with this file
and resume at the first stage that has no commit.
