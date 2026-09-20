# Review, fix and extend the observability feature

## Execution settings

**Model for execution: Sonnet 5 (`claude-sonnet-5`).** The review and this plan were produced on Opus 5;
the implementation stages below are carried out on Sonnet.

This document is the repo copy of the approved plan, kept alongside the existing `demo/teams-acp/PLAN.md`
and `demo/teams-acp/PLAN-sessions.md` convention. It sits at `demo/` rather than under `teams-acp/` because
the work spans `src/`, `demo/agy-acp/` and `demo/teams-acp/`.

## Context

Antigravity built an observability feature across two plans (`~/.gemini/antigravity-cli/brain/abeac7b6…`): a
per-session **usage sheet** (committed as `12c57d3`) and a full-page **dashboard** (still uncommitted:
`demo/components/observability-dashboard.tsx` plus edits to `acp-demo.tsx`, `app-sidebar.tsx`,
`chat-header.tsx`, `observability-sheet.tsx`). Its walkthrough claims verification, but "verified" there
means lint + typecheck + the pre-existing test suite passed. **Not one test covers any observability code**,
and the feature was never run against an agent that actually reports usage.

I reviewed it against the ACP spec, the installed SDK, and the three agents running on this machine. The
architecture is sound and the SDK field names are all correct. But there are confirmed defects, and — more
importantly — the feature is only wired to the *one* data source that most agents don't send, so for two of
your four agents the dashboard is permanently empty by construction.

This plan fixes what exists, tests it, and then extends it into observability that works for **every** agent.

---

## What I verified

### The data sources are narrower than the feature assumes

`usage_update` is a stable ACP session notification (`used`, `size`, optional `cost {amount, currency}`).
`PromptResponse.usage` is explicitly **`UNSTABLE` / `@experimental`** in `@agentclientprotocol/sdk@1.4.0`
(`dist/schema/types.gen.d.ts:3004`) — "may be removed or changed at any point" — and the repo takes it on a
`^1.4.0` caret range. There is no capability flag for either, so a client cannot tell "agent doesn't support
usage" from "no data yet".

Empirically, against the agents running here:

| Agent | `usage_update` | `PromptResponse.usage` | Result in the dashboard today |
|---|---|---|---|
| Claude Code — `:3003`, `claude-agent-acp@0.79.0` | ✅ 4 emission sites | ✅ (no `thoughtTokens`) | Works |
| Antigravity agy — `:3007`, `demo/agy-acp` | ❌ never | ✅ `index.ts:212-222` | Tokens, but no context %, no cost |
| opencode — `:3006` | ❌ (string absent from binary) | ❌ | **Permanently empty** |
| Agents Teams — `:3008`, `demo/teams-acp` | ❌ | ❌ `index.ts:283` returns bare `stopReason` | **Permanently empty** |

Zero `usage_update` events appear in any of the ten recorded `.teams/*/events.jsonl` logs.

### Confirmed defects

1. **Cost disappears mid-turn.** `setSessionUsage` (`src/state/atoms.ts:235`) replaces the whole record.
   Of `claude-agent-acp`'s four `usage_update` sites only the `result` one carries `cost`
   (`dist/acp-agent.js:3509`); the streaming one (`:3941`), `compact_boundary` (`:2756`) and
   `rate_limit_event` (`:4340`) omit it. So cost renders, then vanishes as soon as the next turn streams,
   then returns. It also drags the dashboard's global cost total down with it.
2. **`Infinity%` on a zero-size window.** `ContextWindowCard` (`observability-sheet.tsx:80`) divides
   unguarded, while `contextPercent` (`:250`) guards with `size > 0`. The badge and the card disagree.
3. **Telemetry is never cleared and never bounded.** `clearNotifications`, `teardown`
   (`use-acp-client.ts:274`), `deleteSession` and `closeSession` all leave usage behind; `addTurnUsage`
   appends forever. Clearing a chat keeps its token history; a long session grows without limit.
4. **"Reset Telemetry" wipes everything, silently.** `observability-dashboard.tsx:244` calls
   `clearUsageData()` with no argument — all sessions, no confirmation, despite `alert-dialog` being vendored.
5. **The dashboard hides most data on open.** `agentFilter` defaults to `selectedAgentId`
   (`observability-dashboard.tsx:76`), so a page whose stated goal is "aggregate across all sessions and
   agents" opens filtered to one agent. Sessions known only from the usage maps have no `agentId` and vanish
   under any filter.
6. **Two divergent copies of the same logic.** `formatTokenCount` differs (`.toFixed(1)` vs `.toFixed(2)`),
   `formatCost` differs (`"$0.1234 USD"` vs `"$0.1234"`), and the turn-aggregation reducer is written twice.
7. **`inspectedSessionId` never resyncs** (`observability-dashboard.tsx:77`) — initial state only.
8. **Turn rows keyed by `turn.timestamp`** — two responses in the same millisecond collide as React keys.
9. **`PromptResponse.usage` is never runtime-validated.** `usage_update` goes through
   `zSessionNotification`, but nothing parses the prompt response — `zPromptResponse` is registered
   nowhere on the client path. A malformed `inputTokens` propagates `NaN` through every reducer.
10. **Whole-store subscription.** `useAcpClient` calls `useAcpStore()` with no selector
    (`use-acp-client.ts:95`), re-rendering on every notification. Pre-existing, but usage updates make it
    noticeably hotter. The dashboard already does this correctly with selectors.

### One ambiguity, resolved empirically

The SDK's per-field docs on `Usage` say *"Total input tokens across all turns"* / *"Sum of all token types
across session"*, which would make the UI's summation quadratically wrong. The surrounding type doc says
"for a prompt turn". I resolved it against the implementations: `claude-agent-acp` resets
`session.accumulatedUsage` on every turn activation (`dist/acp-agent.js:1995`), and agy reports per-result
usage. **Both are per-turn, so summing is correct** — but this is an undocumented assumption about an
unstable field, so the plan pins it with a live check and a defensive guard.

---

## Work plan

### Stage 1 — Extract the pure logic and test it

New `demo/lib/usage.ts`, following the existing `demo/lib/*.ts` + `*.test.ts` convention
(`teammates.ts`, `model-effort.ts`, `team-selection.ts`):

- `formatTokenCount`, `formatCost` — one implementation each, replacing both copies.
- `aggregateTurnUsages(turns)` — the reducer, with `Number.isFinite` guards so a bad field yields `0`, not `NaN`.
- `contextPercent(usage)` — returns `null` unless `size > 0`, used by card, badge and table alike.
- `sessionAggregates(sessions, sessionUsage, turnUsages)` and `globalMetrics(stats)` — lifted verbatim out
  of the dashboard so they become testable.

New `demo/lib/usage.test.ts` covers: the optional-field `?? 0` handling, `size === 0`, `NaN` inputs, the
60/80 thresholds, cache-efficiency divide-by-zero, mixed-currency totals, and rows for sessions present only
in the usage maps.

### Stage 2 — Fix the library store

`src/state/atoms.ts`:

- `setSessionUsage` merges instead of replacing: keep the previously reported `cost` when an update omits it.
  This is the fix for defect 1 and needs a comment naming why, because it looks redundant otherwise.
- `addTurnUsage` caps history at a constant (200, matching the timeline's existing display cap).
- `clearUsageData(sessionId)` gets called from `clearNotifications`, `teardown`, `deleteSession` and
  `closeSession` so usage follows the session's lifetime.

`src/hooks/use-acp-client.ts`: validate `response.usage` before storing (a `typeof === "number"` narrowing
helper, or run the SDK's `zUsage` by hand), and type `TurnUsage.stopReason` as the SDK's `StopReason` union
rather than `string`.

New `src/__tests__/usage-state.test.ts` — the store has **zero** coverage today, and `src/**` is the only
tree in the coverage gate (`vite.config.ts`). Covers per-session keying, the cost-merge, the cap,
each `clearUsageData` branch, and that a `usage_update` notification and an `on_prompt_response` with and
without `usage` land correctly.

### Stage 3 — Fix the UI

Rewire `observability-sheet.tsx` and `observability-dashboard.tsx` onto `demo/lib/usage.ts`; default
`agentFilter` to `"all"`; resync `inspectedSessionId` when the active session changes; key turn rows by
index; put "Reset Telemetry" behind the vendored `alert-dialog` and scope it to the inspected session with
an explicit "all sessions" choice.

Add an honest empty state: distinguish *"this agent has not reported usage"* from *"no turns yet"*. Since
ACP has no capability flag for this, derive it — if a session has completed turns but produced no
`usage_update` and no `Usage`, say so and name the agent, rather than showing a blank card.

### Stage 4 — Timing, latency and errors (works for every agent)

This is what makes the dashboard useful for opencode, which reports no tokens at all. Everything here is
derivable from data already flowing — `NotificationEvent` is already stamped with `timestamp`
(`src/state/types.ts:34`).

- New `TurnTiming` in `src/state/types.ts` and a `turnTimings` slice in `atoms.ts`, written from the existing
  `on_prompt_start` / `on_prompt_response` pair in `ListeningAgent` (`src/client/acp-client.ts:308`):
  turn duration, time-to-first-chunk (first `agent_message_chunk` after the start), tool-call count,
  `stopReason`, and error outcome via `on_rpc_error`.
- Extend `teammateStates` (`demo/lib/teammates.ts:57`) with `startedAt` / `endedAt` / `durationMs`. The
  function currently destructures only `notification.data.update` and throws the timestamp away — so this is
  a contained edit with `demo/lib/teammates.test.ts` already in place as its harness.
- Surface both in the dashboard as a latency column and a per-teammate duration on the teammates panel.

### Stage 5 — Stop dropping agy's data

`demo/agy-acp/protocol.ts` already parses `AgyStep.duration_seconds` and `AgyStep.usage` (`:34-35`) and
`stepToSessionUpdates` (`:239`) ignores both. Map them: per-tool-call duration onto the `tool_call_update`,
and per-step usage into a `usage_update`-equivalent. agy reports token counts but no context window, so
emit `usage_update` only when a window size is actually known for the resolved model
(`agy-process.ts:60` captures it) — otherwise keep reporting tokens through `PromptResponse.usage` alone
rather than inventing a denominator. Also count the `denied_actions` retry loop (`index.ts:181-197`), whose
extra model turns are invisible today. Extend `demo/agy-acp/protocol.test.ts`.

### Stage 6 — Make Agents Teams report usage

`demo/teams-acp/index.ts:283` returns `{ stopReason: "end_turn" }` and never notifies usage, which is why
the supervisor shows nothing. Fix it at the source, natively over ACP — no new dependencies, and the
existing dashboard then picks it up for free.

- **Supervisor tokens.** `#streamCallbacks` (`index.ts:306-347`) implements only `handleLLMNewToken`,
  `handleToolStart`, `handleToolEnd`. `handleLLMNewToken` is dead code, because `createSupervisorModel`
  deliberately sets `streaming: false` (`config.ts:91`) — which is exactly why `handleLLMEnd` works: a
  non-streamed `ChatOpenAI` call returns usage in `llmOutput.tokenUsage`, and the `AIMessage` carries
  `usage_metadata` (`input_tokens`, `output_tokens`, `total_tokens`, `input_token_details.cache_read`,
  `output_token_details.reasoning`). Add `handleLLMStart` / `handleLLMEnd` / `handleLLMError` and accumulate
  per turn. Add `handleToolError` too — its absence leaves failed supervisor tools stuck `in_progress`.
- **Teammate tokens.** `AcpMember` (`acp-member.ts:59-67, 154-158`) keeps only `stopReason` and has no
  branch for `usage_update`. Add both to `MemberReply`, and time the call — `onMemberStart` and
  `onMemberDone`/`onMemberFailed` already bracket exactly one teammate turn.
- **Emit it.** Return a real `PromptResponse.usage` for the turn (supervisor + teammates combined), and send
  a `usage_update` through `#notify` (`index.ts:441`), which already persists every update to
  `events.jsonl`. Attach the per-teammate breakdown under `_meta` — note that zod **strips** unknown
  top-level keys on session updates, so `_meta` is the only channel that survives. Reuse the existing
  `TEAMMATE_META_KEY` pattern (`demo/lib/teammates.ts:8`) with a sibling `"use-acp/usage"` key.
- Add `runName` / `tags` / `metadata` to the `RunnableConfig` (`index.ts:252-260`) and expose the supervisor
  model name off `config.ts:89` so runs are attributable. Stamp `events.jsonl` lines with a wall-clock time
  (`session-store.ts:121`) so stored sessions become replayable as timelines.

No LangSmith and no OpenTelemetry, per your choice — neither is installed, and `pnpm-workspace.yaml` sets
`minimumReleaseAge: 20160` plus `blockExoticSubdeps`, which makes new deps slow to land. For the same reason
nothing here adds a charting library: `recharts` is absent and `ui/chart.tsx` is not vendored, so visuals
stay hand-rolled CSS bars on the existing primitives, as the current sheet already does.

---

## Verification

### Offline

```bash
pnpm test      # new: demo/lib/usage.test.ts, src/__tests__/usage-state.test.ts,
               # extended: demo/lib/teammates.test.ts, demo/agy-acp/protocol.test.ts
pnpm lint:ci
pnpm typecheck
npx tsc --noEmit -p demo
```

Plus a replay test: feed a recorded `.teams/*/events.jsonl` through the new derivations and assert the
dashboard state it produces. No model is called.

### Live — you approved cheap prompts on all three

The dev server is already up on `:5173`, with `:3003`, `:3006` and `:3007` listening. `:3008` (teams) is not
running and will need starting.

1. **Claude Code (`:3003`)** — send three short prompts in one session.
   - Confirm cost appears and **stays put while the next turn streams** (defect 1).
   - Confirm `inputTokens` **resets each turn rather than growing monotonically**. This is the empirical
     check on the per-turn-vs-cumulative ambiguity; if it grows, Stage 1's aggregation switches from summing
     to last-wins and I will say so before changing it.
   - Confirm `thoughtTokens` stays 0 — `claude-agent-acp`'s `sessionUsage()` omits it.
2. **agy (`:3007`)** — one prompt. Tokens populate, context card reports "not reported" rather than a
   fabricated percentage, per-tool durations appear.
3. **opencode (`:3006`)** — one prompt. The dashboard shows latency, tool counts and stop reason, and states
   plainly that this agent reports no tokens — instead of today's blank page.
4. **Agents Teams (`:3008`)** — one prompt that delegates to a single teammate, to keep it cheap. Supervisor
   and teammate tokens both appear, and the teammates panel shows durations.
5. Reload mid-session and switch sessions to confirm usage is per-session and survives, and that clearing a
   chat clears its telemetry.

I will report what actually passes, including anything that doesn't.

---

## Walkthrough — what was actually built

Stages 1-6 are done. The gates below pass after every one of them: `pnpm test`,
`pnpm lint:ci`, `pnpm typecheck`, `npx tsc --noEmit -p demo` and `pnpm demo` — plus, from
Stage 6 on, actually booting each bridge, which is the only gate that catches a bad runtime
import.

Test count: **168 → 259 passing** (2 skipped), 22 → 26 files. `src/state/usage.ts` and
`src/state/timing.ts` are both at 100% statements, branches, functions and lines.

**`npx tsc --noEmit -p demo` passes for the first time.** It had never been clean: root
`tsconfig.json` has `"include": ["./src"]`, so `pnpm typecheck` never looked at `demo/`, and a
pre-existing unused `_handlePermissionReject` in `acp-demo.tsx` sat there uncaught.

### Stage 1 — shared arithmetic, tested

`demo/lib/usage.ts` + `demo/lib/usage.test.ts`. The sheet and dashboard each had their own
copy of the token maths and the copies had drifted; there is now one of each.

Three behaviour changes fell out of unifying them:

- `formatCost` returns `null` rather than `"$0.0000"`. A confident zero and "the agent never
  said" are different facts and the old code rendered them identically.
- `globalMetrics` refuses to add different currencies: it returns `costsByCurrency`, and
  `totalCost` is `null` when sessions disagree. The old code summed the amounts and kept
  whichever currency code came last.
- `maxContextPercent` is `number | null`. `0` used to mean both "empty window" and "nobody
  reported one" — and with agy and opencode the second is the common case.

### Stage 2 — the library store

`src/state/usage.ts` (new) holds `mergeSessionUsage`, `sanitizeUsage` and `MAX_TURN_USAGES`.

- **The cost bug is fixed.** `setSessionUsage` now carries the last reported `cost` forward
  through an update that omits it.
- `addTurnUsage` caps history at 200 and mints a unique id per turn.
- `clearNotifications` drops the matching telemetry; `deleteSession` / `closeSession` drop a
  removed session's.
- `on_prompt_response` runs `sanitizeUsage` first. A turn whose *required* counts are
  unusable is dropped; an unusable *optional* count is just left off.

**Deviation:** the plan also said to clear usage on `teardown`. It does not. `teardown`
deliberately leaves `notifications` intact so a reconnect still shows history, and usage is
the same kind of per-session record — and `teardown` is keyed by URL while usage is keyed by
session, so it could not clear only the torn-down connection's sessions anyway.

### Stage 3 — the UI

Both components now read from `demo/lib/usage.ts`. `agentFilter` defaults to `"all"`;
`inspectedSessionId` follows the active session; "Reset Telemetry" is behind an `AlertDialog`
offering *this session* or *all N sessions*.

The empty state is now honest, via `usageReporting`: **waiting** / **silent** / **tokens** /
**full**. "opencode reports no tokens" and "nothing has happened yet" no longer look alike.

**Deviations:** turn rows are keyed by a new `TurnUsage.id`, not by index — biome's
`noArrayIndexKey` forbids index keys, and an id fixes the millisecond collision properly. The
dashboard's `selectedAgentId` prop was removed once the filter stopped using it. Removing the
dead `_handlePermissionReject` also orphaned `rejectPermission`; `permission-request.tsx` has
no reject affordance, so **a permission the user does not accept is never answered and the
agent waits**. Building that UI was out of scope and remains open.

### Stage 4 — timing, latency and errors

`src/state/timing.ts` (new) and a `turnTimings` store slice, fed from `on_prompt_start`, the
`agent_message_chunk` / `tool_call` notifications, and `on_prompt_response`. Per turn:
duration, time-to-first-chunk, tool-call count, stop reason, error, interrupted.

This needs nothing from the agent, which is the point — it works for opencode, which reports
no tokens at all.

- `teammateStates` gained `startedAt` / `endedAt` / `durationMs`, shown per card in the panel.
- The dashboard gained a **Median Turn** KPI and per-session *Median turn* / *Tools* columns.
- The sheet gained a **Turn Latency** card. This was not in the plan, but without it the sheet
  kept saying "opencode does not report usage" over a blank panel while the dashboard showed
  opencode's latency beside it.

Three judgement calls: an unreturned turn is closed as `interrupted` by the next prompt rather
than left open forever; RPC errors are attributed to the active session, since the error
carries no session id and a failed prompt never reaches `on_prompt_response`; and the global
median is a median of per-session medians, so one chatty session cannot outvote a quiet one.

### Stage 5 — agy's dropped data

**Settled empirically first.** A live `agy --output-format stream-json` run showed that
`step.usage` is per-step, `result.usage` is their sum, and the `result` event also carries
`duration_seconds` and `num_turns` — **neither of which `AgyResult` declared**.

- `AgyResult` now declares `duration_seconds` and `num_turns`.
- `stepTiming` maps agy's float seconds onto `_meta["use-acp/timing"].durationMs` on the
  `tool_call_update`. `TIMING_META_KEY` lives in `demo/lib/usage.ts` and is shared, mirroring
  the existing `TEAMMATE_META_KEY` pattern. `_meta` is the only channel that survives the
  client's zod validation, which strips unknown top-level keys.
- The timeline's tool-call card shows that duration.
- **`addUsage` sums usage across the runs of one turn.** A denied action makes the bridge run
  agy twice; it used to return only the last run's tokens, silently discarding the first.
  `runs`, `modelTurns` and agy's own `durationSeconds` ride along in the response `_meta`.

**Deviation: no `usage_update` is emitted from agy.** The plan allowed one when a window size
was known for the resolved model. There is no model catalogue here, and agy reports no
occupancy — inventing a `size` from a published table, or a `used` from per-turn totals, would
be fabricating the one number the card exists to show. Stage 3's "tokens" reporting state
already handles tokens-without-a-window correctly.

An existing test had to change: its fixture always carried `duration_seconds: 0.02` and
asserted the update that dropped it.

### Stage 6 — Agents Teams reports usage

The supervisor showed nothing because `prompt()` returned a bare `{ stopReason: "end_turn" }`.
It now returns a real `PromptResponse.usage`.

`demo/teams-acp/turn-usage.ts` (new, 13 tests) normalises the two shapes a turn spends tokens
in — LangChain's snake_case `usage_metadata` with nested `input_token_details.cache_read` /
`output_token_details.reasoning`, and ACP's flat camelCase `Usage` — and sums them. `TurnUsage`
collects one turn's spend and `reported` stays false when nobody reported anything, so a team
of silent agents returns no `usage` rather than a row of confident zeroes.

- **Supervisor tokens** come from a new `handleLLMEnd`. It works precisely because
  `createSupervisorModel` sets `streaming: false` — a streamed result carries no usage to
  read, which is also why the existing `handleLLMNewToken` was dead code. `tallyFromLLMResult`
  prefers the generation message's `usage_metadata` and falls back to `llmOutput.tokenUsage`.
- **Teammate tokens**: `AcpMember.ask` was reading only `stopReason` off the prompt response
  and discarding `usage`. `MemberReply` now carries `usage` and a measured `durationMs`, and a
  new `onMemberSpend` event folds both into the turn.
- **The breakdown** rides out under `_meta["use-acp/usage"]` as `{ supervisor, members }`.
- **`handleToolError`** was missing, so a supervisor tool that threw left its card
  `in_progress` for good. Added.
- **Event-log timestamps**: `appendEvent` stamps a copy with `_meta[TIMING_META_KEY].at`, so a
  stored session can be replayed as a timeline. The wire copy is untouched, and old files
  still parse.

**Deviation: no `usage_update`, same reason as agy.** It needs a context window `size`, and
the supervisor's OpenAI-compatible gateway publishes none. Tokens are reported; occupancy is
not claimed.

**Deviation: run attribution goes in `configurable`, not `tags`/`metadata`/`runName`.** Those
are not accepted — deepagents narrows the stream config to
`configurable | durability | store | cache | signal | recursionLimit | maxConcurrency | timeout | callbacks | subgraphs`
plus `encoding | streamMode`. `configurable` is the supported channel and carries
`sessionId`, `teamId` and the supervisor model name.

**A bug all four gates missed.** `demo/lib/usage.ts` has a *value* import of `latencyStats`
from `../../src/state/timing.js`. Vite resolves that; Node's type stripping does not, because
no `.js` exists on disk. Every bridge that imported `TIMING_META_KEY` from it died at startup
with `ERR_MODULE_NOT_FOUND` — while `pnpm test`, both typechecks, lint and the demo build all
stayed green. The shared constants moved to `demo/lib/timing-meta.ts`, which imports nothing
from `src/`; `usage.ts` re-exports them so UI code keeps one import site. **Booting each
bridge is now part of the verification, because nothing else catches this class of error.**

### Still open

Every stage is implemented. Live verification against the four running agents has not been
run: only the single agy probe that settled the field semantics, and an `initialize` handshake
against the agy and teams bridges. A permission the user does not accept is still never
answered (see Stage 3).
