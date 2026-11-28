# Kanban → Software Factory: staged plan

## Context

You want a kanban board in the demo, modeled on the layout of the shadcnuikit Kanban template. You create task cards in **Backlog**. Dragging a card to **In Progress** has an agent pick the best ADW for that task and start a Software Factory run on it. The plan is split into stages that each end in a working, reviewable state, so the work stays controlled.

What exists today:
- **Software Factory.** It is an ACP agent behind hub `:3009` (`demo/software-factory-acp/`) with 12 ADWs in `adw-catalog.ts` (`ADWS`, `adwById`, `parseAdwCommand`). A run starts with an ACP `session/prompt` such as `/plan_build_test <request>`. It works in the session's `cwd` (`#workspaceFor(params.cwd)`, `index.ts:174`) and allows one run per folder (`WorkspaceLock` → "workspace busy"). It records runs in `factory_runs` (with `acp_session_id`), served by `GET /api/factory/runs?acpSessionId=` and shown at `#/factory/<adwRunId>`.
- **What is missing.** Nothing chooses an ADW today; the user picks it. There is no task or card model and no drag-and-drop library.
- **Template.** The shadcnuikit template is paid, so we copy its layout (columns with counts, cards with priority, progress, due date and an avatar stack, plus a toolbar) using our own shadcn primitives in `demo/components/ui/`. We do not copy its code.

## Running it

Status: all five stages are built.

1. **Start what it needs:** the backend (`pnpm backend:dev`), Vite (`pnpm dev`), the factory hub on :3009, and the agents the cards' rosters use. The default roster, Claude only, needs Claude on :3003, which also runs the ADW chooser.
2. **Start the worker:** `pnpm kanban:worker`, in a pane of its own.
3. **Use the board:** open the demo's **Kanban** view and add a task in Backlog. Pick its folder; leave the ADW on "Let the agent choose" or set one. Drag it to In Progress.
4. **Optional settings:**
   - `KANBAN_CHOOSER_MODEL=haiku` makes picks quicker.
   - `--max N` changes how many folders run at once (default 3).
   - `--id` names the worker; keep it the same across restarts.

## Decisions (from you)

| Topic | Decision |
|---|---|
| Who runs the work | A headless worker, independent of the browser. Cards are stored in Postgres. |
| ADW choice | Starts automatically. A card can set an ADW override in Backlog, which skips the chooser. |
| Folder | Each card has its own folder. Cards on different folders run in parallel; cards on the same folder queue first-in, first-out. |
| Columns | Backlog → In Progress → Review → Done. Success moves the card to Review, and you move it to Done. A failed card stays in In Progress with a red badge and a Retry button. |

**Note on "backend worker".** The backend (`:3010`) does not use ACP: it has no SDK and no ws dependency. The repo already handles this with the newio connector, where the backend holds the state and a separate Node daemon does the ACP work. The kanban follows the same split.
- The backend holds the card table and its API.
- `demo/kanban-worker/` is a daemon (`pnpm kanban:worker`) that claims cards and talks ACP to the chooser and the factory.

This still gives you what you chose: runs keep going when the tab closes, and state survives restarts.

## Isolation rules (all stages)

These follow the "newio isolated from other agent setups" memory.
- Do **not** modify `demo/software-factory-acp/*`, `demo/hub/*` (including `spawn.ts`), `demo/lib/workspace-path.ts`, newio code, or the demo's stored `acp-demo:cwd*` folders. The kanban is only a client of the factory.
- The card's folder goes only into the factory session's `newSession({ cwd })`. The factory's launch `--workspace` and other users' sessions are unchanged.
- New code lives in:
  - `backend/migrations/017_kanban.sql`
  - `backend/src/kanban/`, `backend/src/routes/kanban.ts`, `backend/src/queries/kanban.ts`
  - `demo/kanban-worker/`
  - `demo/lib/kanban/`, `demo/hooks/use-kanban*.ts`, `demo/components/kanban/`
- A test guards that the worker never calls the factory with anything but a per-session `cwd`.

## Card model (shared contract)

`backend/src/kanban/contract.ts` holds the zod schemas and types. The backend, the demo and the worker all import from it, the same way they share `backend/src/newio/contract.ts`.

```ts
type KanbanColumn = "backlog" | "in_progress" | "review" | "done";
type RunState = "idle" | "pending" | "choosing" | "queued" | "running"
              | "succeeded" | "failed" | "cancelling" | "cancelled";
interface KanbanCard {
  id; title; description; priority: "low"|"medium"|"high"; due_date?: string;
  labels: string[]; folder: string /* absolute */; column_id: KanbanColumn; position: number;
  adw_override?: AdwId; config_id: string /* roster, default "claude" */;
  run_state: RunState; chosen_adw?: AdwId; choice_reason?: string;
  acp_session_id?: string; adw_run_id?: string; error?: string;
  claimed_by?: string; claimed_at?; started_at?; finished_at?; created_at; updated_at;
}
```

The `kanban_card_activity` table holds `(card_id, at, kind, text)`. It records moves, the ADW choice, run start and end, errors and retries, and the card sheet shows it as a timeline.

---

## Stage 1 — Data and API (no UI, no agents)

1. **Migration.** `backend/migrations/017_kanban.sql` creates `kanban_cards` and `kanban_card_activity`. It adds an index on `(column_id, position)` and another on `(run_state, folder)`.
2. **Queries.** `backend/src/queries/kanban.ts` follows the style of `queries/factory.ts`.
3. **Routes.** `backend/src/routes/kanban.ts` is mounted in `backend/src/app.ts`. Folders are validated as absolute paths, the same way the `working-dir` handler in `routes/newio/conversations.ts` does it. The endpoints are:
   - `GET /kanban/cards` and `POST /kanban/cards`
   - `PATCH /kanban/cards/:id` (edit fields; ADW override only while in Backlog)
   - `DELETE /kanban/cards/:id` (refused while the card is running)
   - `POST /kanban/cards/:id/move {column_id, position}`, which applies the state rules:
     - into `in_progress` from `idle`: `run_state = pending`
     - out of `in_progress` while choosing, queued or running: `cancelling`
     - Review → Done, or Review → Backlog: no run change
   - `POST /kanban/cards/:id/retry`: `failed` or `cancelled` → `pending`
   - `GET /kanban/cards/:id/activity`
4. **Worker endpoints.**
   - `POST /kanban/worker/claim {workerId}` claims one card with `UPDATE … WHERE run_state='pending' … FOR UPDATE SKIP LOCKED RETURNING`. It skips folders that already have a `running` card, which gives per-folder first-in, first-out.
   - `POST /kanban/worker/cards/:id/state {run_state, chosen_adw?, choice_reason?, acp_session_id?, adw_run_id?, error?}` reports progress. On `succeeded` it moves the card to Review.
   - `GET /kanban/worker/cancels` lists the cards waiting to be cancelled.
5. **Tests.** Vitest with the existing test DB utilities (`backend/src/test-utils.ts`, `routes/factory.test.ts` pattern) covers:
   - move rules, claim exclusivity and folder queueing
   - retry
   - delete-while-running refusal
   - an override rejected outside Backlog

**Done when:** `pnpm --filter use-acp-backend test`, `typecheck` and `pnpm lint:ci` pass, and you review the API before any UI is built.

### Stage 1 — what was built

Status: done. Its parts:

| Part | Where |
|---|---|
| Tables | `backend/migrations/017_kanban.sql` |
| Contract: types, zod bodies, `KANBAN_ADW_IDS` | `backend/src/kanban/contract.ts` |
| Transitions as pure functions | `backend/src/kanban/rules.ts` |
| SQL | `backend/src/queries/kanban.ts` |
| Routes | `backend/src/routes/kanban.ts`, mounted in `backend/src/app.ts` |

Differences from the plan above:
- **`column` is named `column_id`** everywhere, because `column` is a reserved word in SQL.
- **The claim sets `run_state = choosing`.** The worker then reports `running`, `queued`, `succeeded`, `failed` or `cancelled`. Only the worker that claimed a card may report on it (`not_claimed`), and only while the card is `choosing`, `running` or `cancelling`.
- **New `GET /kanban/worker/held?worker_id=`** lists the cards a worker holds, so it can recover them after a restart (stage 3, step 6).
- **Every write is conditional.** A move, edit, retry or worker report reads the card, works out the change, and writes only if the card is still in the same `run_state` and column. Otherwise it reads again and retries, up to 5 times, then answers `409 busy`. This way a move that races a worker report can't leave a card stuck `cancelling`. Delete is conditional the same way.
- **Move rules:**
  - Into In Progress: always a fresh `pending` run, which clears the last run's ADW, ids and error. This also covers Review → In Progress as a rerun.
  - Back in while still `cancelling`: refused with `still_cancelling`.
  - Out while `pending` or `queued`: back to `idle`.
  - Out while `choosing` or `running`: `cancelling`.
  - A `failed` or `cancelled` card moved out keeps its state until it re-enters In Progress or is retried.
- **Queued cards:** `queued` (folder busy) releases the claim until `retry_at`, which defaults to 30s. The card keeps its place in its folder's queue.
- **The ADW list is copied.** The backend can't import the factory, so `KANBAN_ADW_IDS` repeats the ADW ids, and `demo/lib/kanban/contract.test.ts` checks they match `ADWS`.
- **Every card change writes an activity line** (`kanban_card_activity`), served by `GET /kanban/cards/:id/activity`.
- **Longer test timeouts:** `backend/vitest.config.ts` now sets `hookTimeout: 60s` and `testTimeout: 30s`. Each database test file migrates its own schema behind one advisory lock, and with the new file running in parallel, setups waited past the 10s default. One test already failed that way before this change.

Checks:
- `backend` vitest: 307/307 pass, in parallel and serially. That includes 21 rule unit tests and 13 API tests against a throwaway schema.
- Both typechecks pass: `tsc -p backend`, and `tsc -p demo` (only its 2 errors from before, in observability).
- `pnpm lint:ci` is clean.

Not done: the running backend on :3010 needs a restart to serve `/api/kanban` and apply `017_kanban.sql`.

## Stage 2 — Board UI, manual only (no agents)

1. **Dependency.** Add `@dnd-kit/core`, `@dnd-kit/sortable` and `@dnd-kit/utilities` to the root `devDependencies`. They are demo-only, the same as the other UI dependencies, so the published library stays clean. Check the `minimumReleaseAge` rule in pnpm-workspace.
2. **View and route.**
   - Add `"kanban"` to `DemoView` (`demo/lib/views.ts`) and a sidebar nav entry in `components/app-sidebar.tsx`.
   - Add the render branch in `acp-demo.tsx` next to the factory one, and the hash routes `#/kanban` and `#/kanban/<cardId>` in `demo/lib/kanban/route.ts`. Copy the style of `factory-route.ts` and add tests.
3. **Data.**
   - `demo/lib/kanban/api.ts` is the REST client, styled like `lib/factory-api.ts`.
   - `demo/hooks/use-kanban-board.ts` polls every 2s, the way `use-factory-run.ts` does. Moves update the screen at once and roll back on error.
4. **Components** in `demo/components/kanban/`:
   - `kanban-board.tsx`: a `DndContext` with four sortable columns and horizontal scroll.
   - `kanban-column.tsx`: the header with name and count badge. Backlog's header has a "+" button.
   - `kanban-card.tsx`: shows title, a one-line description, a priority badge, labels, a folder chip (`displayFolder`), the due date and a run-state badge. In stage 3 it also gets the ADW badge and the agent avatar stack.
   - `card-dialog.tsx` (create and edit) has:
     - title, description, priority, due date and labels
     - the folder, picked with the existing `components/workspace-folder.tsx` picker plus recent folders (`lib/workspace-folder.ts`)
     - an optional "ADW override" select fed by `ADWS`
     - a roster select fed by `CONFIG_PRESETS` (both imported from `adw-catalog.ts`, which is safe for the browser)
   - `card-sheet.tsx` (detail drawer, routed by `#/kanban/<id>`) shows the fields and the activity timeline.
   - `kanban-toolbar.tsx` has search plus priority, state and folder filters, and an "Add task" button. The template's List and Table views are out of scope.
5. **Behavior in this stage.** Dragging to In Progress shows "Waiting for worker" (pending), because no worker exists yet.
6. **Tests and checks.** Unit tests cover the pure helpers: filters, ordering and position math, and the column/state badge mapping. `tsc -p demo` must pass, since Vite does not typecheck. Load the page in a browser and check the console is clean.

**Done when:** you can create, edit, drag, reorder and delete cards, and the board survives a reload. You review the look against the template.

### Stage 2 — what was built

Status: done. Its parts:

| Part | Where |
|---|---|
| View | `demo/components/kanban/kanban-view.tsx`. Sidebar entry "Kanban"; `DemoView` gains `"kanban"`; `acp-demo.tsx` renders it when the hash is `#/kanban…` |
| Routes | `#/kanban` and `#/kanban/<cardId>`, in `demo/lib/kanban/route.ts` and `demo/hooks/use-kanban-route.ts`, the same pattern as the factory's |
| Data | `demo/lib/kanban/api.ts` is the REST client, and refusals carry the backend's code and message. `demo/hooks/use-kanban-board.ts` polls every 2s |
| Board helpers | Grouping, `positionAt` (midpoint of the neighbours), filters, the run badge and due dates, in `demo/lib/kanban/board.ts` |
| Components | `kanban-board.tsx` (dnd-kit `DndContext`, `closestCorners`, pointer and keyboard sensors, `DragOverlay`), `kanban-column.tsx`, `kanban-card.tsx`, `card-dialog.tsx`, `card-sheet.tsx`, `kanban-toolbar.tsx` |

How it behaves:
- **Polling and moves.** The board polls every 2s. A poll is dropped if it lands while a write is in flight or a drag is going, so the board doesn't flash back to the old state. A move shows on screen at once and rolls back with a toast if the backend refuses it.
- **Dialog and the folder field.** The dialog is not a `<form>`. Enter in the folder field applies the folder, and with a form it would also submit the card with the previous folder. Enter in the title field submits.
- **Card face.** Shows the priority badge, run badge, title, a two-line description, labels, and the error when the card failed. Its footer has the folder, the ADW (override or chosen) and the due date, red when overdue.
- **Run badge.** A `pending` card reads "Waiting for worker", or "Queued: folder busy" when another card holds its folder.
- **Sheet.** Shows the fields, the ADW and the chooser's reason, the roster and the activity timeline. Its actions are Edit, Retry (failed or cancelled), Open run (`#/factory/<adwRunId>`, once a run exists) and Delete. Delete asks for confirmation and is disabled while a worker holds the card.
- **Not yet:** the agent avatar stack, which comes in Stage 3 once a run has agents.
- **Toolbar.** Has search, plus priority, run-state and folder filters; the folder filter shows only when there are 2 or more folders. Counts read `shown/total` while filtering.
- **Dependencies.** `@dnd-kit/core` 6.3.1, `@dnd-kit/sortable` 10.0.0 and `@dnd-kit/utilities` 3.2.2 are root `devDependencies`.

Checks:
- 19 unit tests in `demo/lib/kanban`: route, board helpers, and the ADW list sync.
- `tsc -p demo` shows only its 2 errors from before. `pnpm lint:ci` is clean.
- Root vitest: the only failures are flaky ones that also fail without these changes, in `newio-connector/engine-usage`, `examples/langchain-memory` and, under load, `software-factory-acp/permissions`, which passes on its own.
- **Browser.** A headless Chrome script against the running Vite dev server and backend:
  - seeds 3 cards, then creates one through the dialog, folder picked by typing and Enter
  - drags a card to In Progress: the backend has it `in_progress/pending`
  - reorders within Backlog
  - reloads: columns, order and the badge persist
  - clicks a card: the sheet opens at `#/kanban/<id>`
  - searches: a single card left

  It passed 6 of 7 runs, with no console errors. The one failure had the card shown in In Progress, while the backend still had it in Backlog 800ms after the drop. That wasn't reproduced, and with network logging moves go out about 45ms after the drop and answer in 50–180ms. The test cards are deleted afterwards.

## Stage 3 — Worker runs the factory with an explicit ADW

1. **Daemon.** `demo/kanban-worker/` contains `cli.ts`, `worker.ts`, `factory-client.ts` and `config.ts`. Add the `kanban:worker` script to the root `package.json`.
2. **Loop.** The worker claims a card, then:
   - Picks the ADW: `adw_override`, otherwise the stage-4 chooser. **In this stage, a card without an override fails with "no ADW chosen".**
   - Runs `factory-client.start(card)` and marks the card `running`.
   - Reports `succeeded` or `failed` from the prompt's `stopReason` and the final `factory_runs.status`.
3. **`factory-client.ts`** reuses `AcpMember` (`demo/teams-acp/acp-member.ts`) against `ws://localhost:3009/message`. It:
   - sets `cwd` to the card folder
   - sets the session's `config` option to `card.config_id`
   - sends `/<adw> <title>\n\n<description>`
   - reads the adw run id from the first update that carries `FACTORY_META_KEY` (`demo/lib/factory-meta.ts`), falling back to `GET /factory/runs?acpSessionId=`, and saves `acp_session_id` and `adw_run_id`
4. **Cancel.** The worker polls `/kanban/worker/cancels` and calls ACP `session/cancel` (the factory's `cancel()` aborts every member). The card ends `cancelled` and stays in the column you moved it to.
5. **Folder busy.** If the factory still answers "workspace busy", from a run started outside the kanban, the card goes back to `queued` and retries with backoff.
6. **Crash recovery.** On start, the worker re-checks cards it had claimed that are still `running` or `choosing` against `GET /factory/runs/:adwRunId`:
   - finished run: report its result
   - still running: wait on it
   - otherwise: mark the card failed with "worker restarted"
7. **Card UI.** The card shows the ADW badge, a link "Open run" to `#/factory/<adwRunId>`, the error text and a Retry button. The agent avatar stack comes from `adwById(adw).requiredAgents`, which maps naturally onto the template's assignee avatars.
8. **Tests.** Cover the worker loop with a fake factory client: success, failure, cancel, busy-requeue and restart recovery. Add the isolation test: the only cwd sent is the card's folder, and no file under `demo/software-factory-acp` or `demo/hub` changes.

**Done when:** a real run works end to end, with hub `:3009` and Claude `:3003` running in tmux `av`.
- Create a card in a scratch git repo with override `prompt`, drag it, and watch it run and land in Review.
- Then try `plan_build_test`.
- Cancel one run mid-way.
- Queue two cards on the same folder.

### Stage 3 — what was built

Status: done. Its parts:

| Part | Where |
|---|---|
| Worker | `demo/kanban-worker/`, run with `pnpm kanban:worker [--max 3] [--id name] [--quiet]`. Env: `KANBAN_API` (default `http://127.0.0.1:3010/api`), `KANBAN_FACTORY_URL` (default `ws://localhost:3009/message`) |
| Backend client | `api.ts`: claim, report, held, cancels, and the factory run record |
| Request text | `request.ts`: `/<adw> --config <roster> <title>\n\n<description>`. A title-only card gets a `Task:` prefix, so the factory never reads the title as a file path |
| Factory client | `factory-client.ts`: one `AcpMember` per card on the factory hub, `cwd` = the card's folder |
| Worker loop | `worker.ts`: `KanbanWorker` with `tick()` / `recover()` / `stop()`, plus the pure `outcomeReport` and `recoveryReport` |
| CLI | `cli.ts`: a 2s tick, and SIGINT/SIGTERM cancel running cards and wait for their reports |

How a run goes:
1. **Before claiming.** The worker checks the hub's `GET /status` and claims nothing while it doesn't answer. Cards stay "Waiting for worker".
2. **The run.** It reports `running` with the chosen ADW. The factory's run id comes from the first update carrying `FACTORY_META_KEY`, and is reported with the ACP session id. When the turn ends, the outcome comes from the factory's `GET /api/factory/runs/:adwRunId` record, retried until it leaves `running`, and not from the stop reason. Without a record, the closing ✅/❌/⏹ line decides.
3. **Errors.** "workspace busy" puts the card back in the queue after 30s. Any other refusal fails the card with the factory's message, for example `cwd does not exist`. A card without an ADW fails with "No ADW to run: set one on the card in Backlog". That becomes the chooser's job in Stage 4.
4. **Cancel.** A card the board asks to cancel gets ACP `session/cancel`.
5. **Restart recovery.** A card from an earlier worker process that never started goes back in the queue. A run that finished is reported from its record. A run the worker's stop ended, which the factory records as cancelled ("factory process closed"), is reported as **failed** with a reason, not cancelled, because nobody asked for it.
6. **Report retries.** Reports are retried for about a minute on network or 5xx errors, for example the backend's `--watch` reload, so a lost final report can't strand a card in `running`. A 4xx refusal is final.

Other changes:
- **Backend.** The activity log gets a "factory run <id>" line when the worker first reports the run id.
- **Card UI.** Adds the agent avatar stack: initials of `adwById(adw).requiredAgents`, coloured by role. ADW, Open run and Retry were already there from Stage 2.
- **What a worker crash means.** The hub (no client id) ends a connection's factory process when the connection closes. A worker crash or stop therefore ends its runs, and they don't keep going without the worker.

Checks:
- 22 worker tests with a fake backend and factory:
  - success, failure, cancel, cancel of a card nothing here runs
  - busy → queued, max parallel, nothing claimed while the hub is down
  - restart recovery, report retries
  - the isolation test: the factory only ever gets the card's own folder
- 35 backend kanban tests.
- `pnpm lint:ci` is clean, and both typechecks pass, the demo with only its 2 errors from before.
- `git diff` since Stage 1 shows nothing under `demo/software-factory-acp`, `demo/hub`, `demo/lib/workspace-path.ts` or newio.
- **End to end** against the real hubs (`:3009` factory, `:3003` Claude, roster `claude`), on a throwaway git repo in the scratchpad:
  - Two `prompt` cards on one folder ran one after the other. The first, run `fa2a06dd`, wrote `HELLO.md` and moved itself to Review.
  - Moving the second, run `0f909fe4`, to Backlog cancelled it within a second.
  - A `plan_build_test` card, run `c30d04b9`, ran request → plan → build → test_1 → commit, all success. It committed "Add subtract function and test" with its spec, `npm test` passed 2/2, and the card went to Review.
  - Killing the worker with `kill -9` mid-run left the card `running`. The restarted worker settled it at once, then Retry ran it again (`f41f547c`) to Review. The settle said "cancelled", because the failed-with-reason rule above came after this check; it is unit-tested.
  - A card with no ADW and a card with a missing folder both failed with clear errors.
  - Screenshots of the board and a card sheet showed no console errors. The test cards were deleted afterwards.

## Stage 4 — The ADW chooser agent

1. **`demo/kanban-worker/chooser.ts`.** It asks Claude through hub `:3003` (an `AcpMember`, configurable in `config.ts`) in a short-lived session per card.
   - The prompt is built from the `ADWS` catalog: id, name, description and phases. It adds short selection rules, for example "read-only question → scout", "needs a spec only → plan", "code change with tests in repo → plan_build_test", "large feature → simple_sdlc", "docs for recent changes → document".
   - It passes the card's title, description and labels.
   - The reply must be JSON `{adw, reason, confidence}`. It is parsed with `extractJsonObject`/`parseEnvelope` (`demo/software-factory-acp/json-extract.ts`) and a zod schema that only accepts known `AdwId`s, with one retry asking to fix the JSON.
2. **Card state.** The card goes `choosing` → (chosen) → `running`. The reason and confidence appear on the card sheet and in the activity log.
3. **Failure.** If the chooser fails (unreachable or bad output), the card becomes `failed` with a "Pick ADW" action that sets the override and retries. The worker never silently falls back to a default ADW.
4. **Tests.** Cover the chooser prompt rendering, parsing (valid, unknown id, malformed then fixed), and how the worker uses override versus chooser.

**Done when:** you check the chooser's picks on 5–6 sample tasks of different kinds, and tune the rules in the prompt based on what you see.

### Stage 4 — what was built

Status: done. Its parts:

| Part | Where |
|---|---|
| Chooser | `demo/kanban-worker/chooser.ts`: `AcpChooser` asks the agent at `KANBAN_CHOOSER_URL` (default Claude Code, `ws://localhost:3003/message`), on `KANBAN_CHOOSER_MODEL` if set (e.g. `haiku`) |
| Prompt and parsing | `choosePrompt` builds the question from `ADWS` (id, description, the phases that always run) plus ordered selection rules and the card's title, labels and description. The reply must be `{adw, reason, confidence}`, checked by a zod schema that only accepts known ids (via the factory's `parseEnvelope`), with one "fix the JSON" retry |
| Worker | A card without an override goes choosing → chooser → running, with `choice_reason` "<reason> (<confidence> confidence)". A card with an override never asks the chooser. A chooser failure fails the card with "Couldn't choose an ADW: … Pick one on the card and retry.", and never falls back to a default. A card moved out while its ADW is being chosen ends `cancelled`, with no run |
| Pick ADW | `POST /kanban/cards/:id/retry {adw_override?}`. Retrying a failed or cancelled card with an ADW keeps it as the card's override (activity: "ADW set to X for the retry"). The sheet's Retry button gets a "Retry with ADW" menu listing every ADW with its description, the last one used marked |

Two decisions:
- **Retry is the only way to change the override outside Backlog.** Card edits stay Backlog-only, so a failed card can be fixed in one step without moving it back.
- **The chooser never sees the card's repo.** Its session opens in an empty folder of its own (`$TMPDIR/kanban-chooser`), because `AcpMember` approves every permission request by itself. A chooser that reads the repo before picking is still the optional later item in Stage 5.

Checks:
- 9 chooser tests (prompt, parsing, retry, give-up, unreachable hub) and 5 new worker tests (chooser pick, override skips the chooser, chooser failure, cancel while choosing, no chooser).
- 2 new backend checks: Pick ADW in the rules, and in the API including an unknown ADW.
- 54 demo/worker and 43 backend kanban/migration tests pass. Lint is clean and both typechecks pass.
- `git diff` since Stage 1 shows nothing under the factory, the hub, `workspace-path`, `teams-acp` or newio.
- **The real chooser** (Claude on :3003, default model) on 6 sample tasks: it picked the expected ADW for all 6, in 8–11s each.
  - "where is X" → scout
  - "design … no code yet" → plan
  - a README typo → prompt
  - "CSV export … include tests" → plan_build_test
  - Stripe payments → simple_sdlc
  - "write up changes since v0.3.0" → document
- **End to end, chooser path.** A card with no ADW, "Where are the math helpers tested?", went to choosing, then scout (high confidence), then factory run `caa10dbd`, then Review, about 36s in all. The repo was unchanged and the chooser's folder stayed empty.
- **End to end, Pick ADW.** In headless Chrome, a failed card's "Retry with ADW" menu showed every ADW. Picking Scout retried the card with `adw_override: scout`, and the worker ran it. The test cards were deleted afterwards.

## Stage 5 — Live progress and polish

- **Progress on the card.** Show completed phases out of planned phases for the run. Use `use-factory-run`/`factory-api` data with `remainingPlanned`. This fills the template's progress bar, with a compact current-phase line under the title.
- **Review column.** Show the commit or commits the run made, from the factory envelopes or `/events`, and a "Rerun" action (Review → In Progress) that starts a new session.
- **Optional later.** Live updates through SSE instead of polling, and a repo-aware chooser that is allowed to read the folder before it picks.

**Done when:** the board shows each run's progress while it runs, without opening the run page.

---

### Stage 5 — what was built

Status: done. Its parts:

| Part | Where |
|---|---|
| Progress helpers | `demo/lib/kanban/progress.ts`. `runProgress` counts the stages that ended out of every stage run or still certain to run (`remainingPlanned`, as the factory's waterfall counts), and gives the stage running now or the one that failed. A successful run reads 100% even when optional fix stages were skipped. `runCommits` collects the `{ sha, message }` that the factory's commit phases log |
| Run data | `demo/hooks/use-kanban-runs.ts` fetches the factory run behind each card. It polls every 2s only while the run is going. A finished run is fetched once, then its events once for the commits, and never again |
| Card | A progress bar on In Progress and Review cards: violet while running, green on success, red on failure. The caption reads "Stage 3/5 · build (builder)", "Failed at plan (planner)" or "5/5 stages". Review cards also show the last commit, with "+N" for more |
| Sheet | A Run section with the bar and every commit. For an ADW with no commit phase (build, build_test, prompt…) it says the changes are left uncommitted in the folder. Review and Done cards get **Run again**, which moves the card to the end of In Progress, so the chooser picks again unless the card has an override. Delete is now an icon button, so the actions fit on one line |
| Plumbing | The board's `badgeFor` became `viewFor`, which returns `CardView { badge, progress, commits }` |

Left out: live updates over SSE instead of polling, and a chooser that can read the repo. Both stay optional. Polling at 2s showed every stage, and the chooser routed all the samples correctly without seeing any repo.

Checks:
- 5 new progress tests. 59 demo/worker and 36 backend kanban tests pass. Lint is clean, and both typechecks pass, the demo with only its 2 errors from before. The isolation diff is still empty.
- **Live, headless Chrome against the real hubs.**
  - A card with no ADW, "Add a multiply function": the chooser picked `build_test` ("small change that explicitly requires a test"). The board showed "Stage 2/3 · build (builder)" while it ran, and it reached Review at 3/3, 100%. Its sheet says Build + Test doesn't commit.
  - Clicking **Run again** on it sent it back through the chooser (`build_test` again, run `7e5c9f53`).
  - Meanwhile a `plan_build_test` card on the same folder showed "Queued: folder busy", then "Stage 2/5 · plan (planner)", then "Stage 3/5 · build (builder)". It reached Review at 5/5 with commit `b372534 Add divide function that throws RangeError on division by zero`. The commit is in the repo, and `npm test` passed 5/5.
  - No console errors. The test cards were deleted afterwards.

## How we work through it

- One stage at a time. Each stage ends with tests, typecheck, `pnpm lint:ci` and a manual check, then a commit on a branch, `feat/kanban`, branched from `feat/context`. `main` has none of the backend, factory or newio code: it is 165 commits behind. You confirm before the next stage starts.
- This file is the plan of record. Update it at the end of each stage with what was actually built.
- Before any end-to-end check, look at the running system first: the tmux `av` panes, `ss -ltnp`, and `GET :3009/status`.

## Verification summary

- **Backend:** `pnpm --filter use-acp-backend test` and `typecheck`.
- **Demo and worker:** `pnpm test`, `tsc -p demo`, `pnpm lint:ci`.
- **Browser:** load `#/kanban` with a clean console; drag-and-drop, reload persistence and filters work.
- **End to end:** run against a throwaway git repo, never `use-acp` itself, with `:3009` and `:3003` up:
  - override run
  - chooser run
  - cancel
  - same-folder queue
  - worker restart in the middle of a run
  - a failed run, then Retry
