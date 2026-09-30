# Software Factory: status that's true, agent state that's visible, messages that are short

## Context
In the chat view, a factory stage's Teammates card stays **"working"** after the stage is done.

**Root cause:** `demo/software-factory-acp/index.ts` opens each stage with `phaseToolCall()`, which tags the update with both `TEAMMATE_META_KEY` and `FACTORY_META_KEY`. The closing `tool_call_update` in `onPhaseEnd` carries only `FACTORY_META_KEY`. `teammateStates()` (`demo/lib/teammates.ts`) skips any update without teammate meta, so the card never leaves "working". Teams-acp tags every update, which is why only the factory shows this.

**Related gaps:**
- If a run dies (process killed, bridge crash), the chat is left with stage cards that never close, and a reloaded session replays them as working forever.
- The chat never shows *what* an agent is doing: which tool, a gate retry, a JSON fix.
- It doesn't say clearly when the user has to act (agent bridge not running, workspace locked, config not ready, run not accepted).
- The end-of-run summary lists every stage (about 15 lines), repeating what the plan card and the Teammates panel already show.

**User's direction:**
- Don't change the chat screen's style or the stage components.
- Make status and agent state high-fidelity, and make it clear when the user must act.
- Keep messaging concise so it doesn't spend tokens.
- CSS-only animation, using the existing `tw-animate-css` and Tailwind transitions. No new dependency.

## Approach
All of this is protocol and data work in the factory agent, plus small wording and behaviour changes in the existing components (`teammates-panel.tsx`, `tool-call.tsx`, the plan card). No new components and no restyling.

### 1. Status fidelity (the bug)
- **New `stageUpdate()` in `demo/software-factory-acp/progress.ts`.** It builds every per-stage `tool_call_update` with **both** metas:
  - `TEAMMATE_META_KEY {memberId: phaseId, memberName}`
  - `FACTORY_META_KEY {adwId, phaseId, attempt, passed}`
  - `TIMING_META_KEY {durationMs}` on the terminal update (`demo/lib/timing-meta.ts`), so the existing tool card and teammate card show the real duration.

  `onPhaseEnd` in `index.ts` uses it. The terminal update carries one line of `content`: the stage's envelope `summary`, or its error's first line. That line becomes the card's `finalText`. Nothing longer is sent.
- **Close dangling stages.**
  - In `prompt()`'s `finally`, any stage that opened but never got a terminal update (tracked in a `Set` in `index.ts`) gets `failed` with "interrupted".
  - `shutdown()` does the same for active runs.
  - In `loadSession()`, after replaying the log, any stage `toolCallId` that was opened but never closed, with no active run, gets one synthetic `failed · interrupted` update appended.

  Pure helper `openStages(events: SessionUpdate[])` in `progress.ts`, with tests.
- **Terminal statuses are final in `teammateStates()`.** A late `in_progress` never reopens a finished card.
- **Cancellation reads as cancelled.** It keeps using the `failed` ACP status, but the teammate meta carries `outcome: "cancelled"`, and the card shows "cancelled" through the existing destructive badge.

### 2. Agent state, live and concise (existing card UI)
The Teammates card already shows `lastTool` while working. Feed it real, short activity lines by sending teammate meta `tool` on in-progress `tool_call_update`s for the stage. Examples:
- `read src/app.ts`
- `bash: pnpm test`
- `gate diff_matches_claims ✗ → retry 2/2`
- `fixing JSON reply 1/2`
- `quality: test ✗ exit 1`

**Source:** a new `onActivity(phase, line)` callback on `Run`, called from:
- `Run.onMemberUpdate` for finished tool spans;
- `agents.ts` for gate fail/retry and JSON fix;
- `Run.qualityContext().onCheck` for quality checks.

`index.ts` turns each line into a `stageUpdate`.

**Throttle:** at most 1 update per stage every 750 ms (latest line wins), so a chatty agent can't flood the chat log or the session file.

`TeammateState` gains `attempt?`/`retries?`, read from factory meta. The existing badge text shows `working · retry 2/2` while retrying. Same Badge variant, no style change.

### 3. When the user must act: one line, with the fix
Blocking conditions become a single short `agent_message_chunk` naming the cause and the action. No markdown essays. Cases:
- **Agent bridge unreachable.** `AcpMember` connection refused / ECONNREFUSED: detect in `agents.ts` and rethrow as `builder: can't reach claude at ws://localhost:3003 — start its bridge`. The phase error, the card's `finalText` and the run summary all carry this line.
- **Workspace locked:** `workspace busy: run ab12cd34 is active — wait or cancel it`.
- **Config not ready:** one line per problem, capped at 3, then `+N more`.
- **Not a git repo / nothing to commit:** the existing messages are already one line; keep them.
- **Run not accepted:** the end line names the reason and the next command, e.g. `tests still red after 3 fixes — /build_test to retry`. A small map from ADW to retry command lives in `adw-catalog.ts`.

A stage that failed because of the user's environment (bridge down, lock, not a repo) is tagged `outcome: "blocked"` in teammate meta. The card shows **needs you** in the existing warning badge variant, instead of "failed".

### 4. Concise messaging (fewer tokens, less noise)
- **`summaryMarkdown` becomes one line**, e.g. `✅ Simple SDLC · ab12cd34 · 15 stages · 37s · 106k tok · $0.10` or `❌ Simple SDLC · ab12cd34 · failed at test_3: <first line>`. No per-stage list; the plan card and Teammates panel already show the stages.
- **The start line shortens** to `▶ Simple SDLC · ab12cd34 · config claude · #/factory/ab12cd34`.
- **Config/ADW switch notices** stay one short italic line (already).
- **Stage `tool_call` titles** stay `build (builder)`. No task text is streamed into the card, and no agent `delta` text goes to the chat. The full envelope and prompts stay in the factory view.
- **Prompts to agents:** they stay upstream's verbatim; the correction texts are already one or two lines. Add a unit test that caps each correction under 400 chars, so nobody grows them.

### 5. CSS-only motion (existing components, same look)
Uses `tw-animate-css` classes the project already loads.
- **Teammate card status change:** the badge gets `animate-in fade-in zoom-in-95` keyed on the status, so it animates only when the status changes. A newly added card gets `animate-in fade-in slide-in-from-bottom-1`.
- **Teammates header count:** the number transitions with `tabular-nums` and a key-based `fade-in`.
- **Factory view:**
  - A waterfall row entering (a new stage) gets `animate-in fade-in slide-in-from-left-2`.
  - A completed bar flashes once (`animate-in zoom-in-[1.02]` keyed on status).
  - The stage detail panel opens with `animate-in fade-in slide-in-from-top-1`.
- **Reduced motion:** all of it sits behind `motion-safe:` variants.

## Files
- `demo/software-factory-acp/progress.ts` (+test): `stageUpdate`, `openStages`, the one-line `summaryMarkdown`/start line, activity throttle helper.
- `demo/software-factory-acp/index.ts`:
  - use `stageUpdate` everywhere;
  - track open stages and close them in `finally`, `shutdown` and `loadSession`;
  - send blocked/next-action lines;
  - wire `onActivity`.
- `demo/software-factory-acp/runner.ts`, `agents.ts`: the `onActivity` hook, unreachable-bridge detection, `outcome` classification (`blocked` / `cancelled` / `fail`). Tests in `runner.test.ts` and `agents.test.ts`.
- `demo/software-factory-acp/adw-catalog.ts`: `retryCommand(adwId)`.
- `demo/lib/teammates.ts` (+test):
  - terminal statuses are final;
  - read `outcome` (cancelled / blocked → "needs you") and `attempt/retries`.
  - `TeammateStatus` gains `"cancelled" | "blocked"`, which render through the existing badge variants (destructive / warning).
- `demo/components/teammates-panel.tsx`: badge label and variant mapping for the new statuses, plus the motion-safe animate classes. Layout unchanged.
- `demo/components/factory-waterfall.tsx`, `factory-phase-detail.tsx`: motion-safe enter/complete classes only.

## Verification
- **Unit tests:**
  - `teammateStates` closes on a factory terminal update; a late `in_progress` doesn't reopen it; cancelled and blocked map correctly.
  - `stageUpdate` carries all three metas.
  - `openStages` finds unclosed stages in a replayed log.
  - The summary is one line.
  - The activity throttle keeps the latest line.
  - Correction prompts stay under the cap.
  - The unreachable-bridge error message is right.
- **Commands:** `pnpm test`, `pnpm typecheck`, `npx tsc -p demo`, `pnpm lint:ci`.
- **End to end:**
  1. Reuse `/tmp/factory-e2e/drive.ts`, extended to go through the ACP server path. Or run a real `/prompt` ADW on the claude config in a scratch repo, with the user's go-ahead since it spends tokens.
  2. In the chat, confirm every stage card ends done/failed with its duration, and the Teammates header reads "15 done".
  3. Confirm live activity lines appear, and the end message is one line.
  4. Kill the factory process mid-run, reload the session, and confirm the open stage shows interrupted rather than working.
  5. Stop the Claude bridge and confirm the stage shows **needs you** with the one-line fix.
  6. Take headless-Chrome screenshots of the chat and factory views to confirm there's no style change.
