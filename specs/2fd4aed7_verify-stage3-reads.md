# Resume at verify_1: Stage 3 (context-aware reads), no plan or build

## Request

"skip plan and build. resume from verify_1 stage". **The builder must not implement anything.**
The code is already in the working tree. This session goes straight to verification of it.

## Where things stand (checked 2026-09-30, branch `feat/factory`, HEAD 0599112)

- Authoritative design: `specs/a0a953d2_high-fidelity-observability.md` (§3 stages, §4 verification).
  Resume plan that drove the last build: `specs/12fa01fa_resume-context-observability.md`.
- Committed: Stage 1 (e66b381) and Stage 2 / migration 004 (0599112).
- Session `12fa01fa` build ended `status: fail` with `ACP connection closed` while it was on
  **Stage 3 — Reads**. It left these uncommitted changes, which are the subject of verification:
  - `backend/src/contract.ts`: GroupBy dimensions, `ChildTurnView`, `ContextScopeView`,
    `ContextPoint`, `ContextsResponse`, `ContextTimelineResponse`, filter option lists
  - `backend/src/queries/common.ts`, `options.ts`, `sessions.ts`, `summary.ts`, `turns.ts`
  - new `backend/src/queries/contexts.ts` (`listContexts`, `contextTimeline`)
  - `backend/src/routes/observability.ts`: `GET /observability/contexts` and
    `GET /observability/contexts/:contextId/timeline`
  - new `backend/migrations/005_context_cost_deltas.sql`: adds the `observability_context_cost_deltas`
    view (per-context deltas, including `included_in_parent` contexts) and redefines
    `observability_cost_deltas` as that view filtered to `NOT included_in_parent`. **This is not in the
    spec.** It is the builder's addition, so per-context reads (Explorer lanes, team member rows) can
    show a member's own cost without double-counting totals. Adding it as a new migration is correct,
    since 004 is already committed and must not be edited.
  - tests: `backend/src/routes/observability.test.ts` (+360 lines), `backend/src/db/migrate.test.ts`,
    `backend/src/dimensions.test.ts`, `demo/hooks/observability-hooks.test.ts`,
    `demo/lib/observability-merge.test.ts`, plus `demo/lib/observability-merge.ts` (`teammates` →
    `children` rename fallout)
- Nothing from Stages 4–8 exists yet. Verification covers Stage 3 only.

## Verification steps (verify_1)

Run from the repo root and judge each by exit status.

1. `git diff --stat` + `git status --short` must match the file list above. Anything else was
   written by the crashed builder: inspect it and report it.
2. Static checks: `pnpm lint:ci`, `pnpm typecheck`, `pnpm --filter use-acp-backend typecheck`.
3. Tests with the DB **running**:
   - `pnpm db:up`, then export `OBSERVABILITY_DATABASE_URL` from `.env.local` (or
     `.env.example.local`).
   - `pnpm test -- --run` (root) and `pnpm --filter use-acp-backend test`.
   - Confirm the backend DB suites (`routes/observability.test.ts`, `db/migrate.test.ts`) actually
     ran, meaning they show non-zero executed tests and none are skipped. **A skipped DB suite is a
     failure.** If the DB cannot start, report that as a blocker, not as a pass.
4. Check the Stage 3 test coverage in `backend/src/routes/observability.test.ts` against spec §3
   Stage 3 "Tests". Each case must exist and pass:
   - Teams turn 1000 tokens: supervisor model A plus included members B=300 and C=200 → by-model
     A=500, B=300, C=200, session total 1000
   - factory session with two non-included `agent_turn` rows is counted once
   - cost deltas 0.10 → 0.25 (X) → 0.40 (Y) give X=0.25, Y=0.15, total 0.40; a `from` filter
     after the first snapshot gives 0.30; a reset 0.40 → 0.05 adds 0.05
   - cache hit rate for one anthropic row and one openai row (the OpenAI-semantics comment is kept)
   - `listContexts`: root plus two children with correct parent ids, and a compaction counted once
   - timeline pagination is ascending with no gaps
   - migration 005: the member context's own cost shows in the contexts view but not twice in totals
5. Spec conformance review (read the diff; don't rewrite it):
   - Every token/cost read goes through `observability_spend` / `observability_cost_deltas` (or the
     new `observability_context_cost_deltas` for single-context reads), never raw sums over
     `observability_events`.
   - `TeammateView` → `ChildTurnView` and `teammates` → `children`, with no stale imports
     (`grep -rn "TeammateView\|\.teammates" backend demo src`).
   - `SessionRollup.cost` is null when `costsByCurrency` has more than one currency.
   - The contexts route caps `limit` at 500. Timeline default is 500, max 2000, using
     `encodeCursor`/`decodeCursor`.
   - `filters` endpoint returns `harnesses`, `vendors`, `efforts`.
6. Optional, if the dev DB has data: `pnpm --filter use-acp-backend db:migrate` applies 005 cleanly,
   and `curl` of `/observability/contexts?sessionId=<id>` and `/observability/summary?groupBy=context`
   return 200.

## Outcome handling

- All green → report success and suggest the Stage 3 commit subject
  `feat(backend): context-aware summary, sessions, contexts and timeline reads` (include
  `specs/12fa01fa_*` and this spec if they are still untracked).
- Failures → list each with its command and output excerpt so a follow-up build can fix it. Do not
  fix code in verify.
- Next stage after a Stage 3 commit: spec Stage 4 (Emitters).
