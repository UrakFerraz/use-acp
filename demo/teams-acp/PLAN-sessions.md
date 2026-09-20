# Teammates panel and resumable team sessions

The two plans behind commit `6156606` (`feat(demo): teammates panel, and team
sessions that survive a reload`). They extend the Agents Teams feature described
in [PLAN.md](./PLAN.md): the first makes a teammate's work visible while it runs,
the second makes a team session survive a reload.

---

## Watch the teammates work, in their own panel

### Context

When a team runs, the demo shows the supervisor's chat and one tool call per teammate — but nothing while a teammate works. A GEO audit delegates five specialists that each run for minutes, and the UI sits silent until each one finishes and dumps its whole reply into a collapsed card. You want to watch them working, each one's output on its own, in an area separate from the main agent's conversation.

What exists today:

- `demo/teams-acp/index.ts` sends a `tool_call` when a member starts (title `"<Member>: <task>"`, kind `think`) and a `tool_call_update` when it finishes or fails. `TeamEvents.onMemberText` is already plumbed through `agent.ts` and `AcpMember.ask()` — **the bridge just never uses it**, so live text is thrown away.
- `AcpMember` already collects the member's own tool-call titles into `reply.toolCalls`, but only files them in the note at the end.
- The timeline merges tool calls with `mergeToolCalls` (`src/state/utils.ts`), which **concatenates the `content` of every update**. Streaming deltas as `content` would grow a card to "Content (312)" — so live text must not travel as `content`.
- `demo/acp-demo.tsx` has `notifications` for the active session, which is all the panel needs.

### Approach

#### 1. The bridge streams each teammate's output (`demo/teams-acp/`)

- Tag every teammate update with `_meta["use-acp/teammate"] = { memberId, memberName }`, on the opening `tool_call` and on each update. The panel keys off that rather than parsing titles.
- On `onMemberText`, send a `tool_call_update` for that member's tool call carrying `_meta[...] = { memberId, memberName, delta }` and **no `content`**, so the timeline card stays clean while the panel gets the stream.
- Coalesce deltas per member on a ~300 ms timer (a pure `TextBatcher` helper in `demo/teams-acp/stream-batch.ts`, tested), so a chatty member doesn't flood the socket. Flush on completion.
- Add `onToolCall` to `AcpMember`, so a member's own tool calls stream as `_meta` events too (`tool: "grep_search: ..."`). Today they're only visible after the fact.
- Completion and failure keep sending `content` and a final status, exactly as now.

#### 2. Deriving teammate state (`demo/lib/teammates.ts`, new, pure and tested)

`teammateStates(notifications)` walks the session's notifications and returns, in the order they started: `{ memberId, name, status, text, tools, finalText }`.

- `tool_call` with the teammate meta starts a card; `status` follows the updates (`in_progress` → `completed` / `failed`).
- `delta`s append to `text`; `tool` entries append to `tools`.
- The final `content` becomes `finalText`, so a reopened or reloaded session still shows each teammate's answer even though the live deltas are gone.
- Tool calls without the meta — the supervisor's own `read_file`, `geo_score`, `save_report` — are ignored, which keeps the panel to teammates only.

#### 3. The panel (`demo/components/teammates-panel.tsx`, new)

One card per teammate: name, a status badge reusing the timeline's spinner/check/cross treatment, a **live tail of the last few lines**, the latest "ran …" line, and a collapsible with the full transcript and the final answer. The panel renders nothing when there are no teammates, so single-agent sessions look exactly as they do today.

#### 4. Layout (`demo/acp-demo.tsx`)

Inside `SidebarInset`, the chat column and the panel sit side by side below `ChatHeader`:

- chat column: `flex min-w-0 flex-1 flex-col` holding the timeline and the composer/permission block, unchanged;
- panel: `hidden w-96 shrink-0 border-l lg:flex` on wide screens;
- below `lg`, the same panel renders as a collapsed strip above the composer, so it still works on a narrow window.

### Verification

- `pnpm test` with new tests: the batcher (coalescing, flush-on-end), and `teammateStates` (start → deltas → completion; a failure; ordering by start; supervisor tool calls ignored; a reloaded session showing `finalText` with no deltas).
- `pnpm lint`, `npx tsc --noEmit -p demo`, `pnpm typecheck`, and `pnpm demo` to confirm the bundle still builds.
- No live team run, to avoid the cost. The panel is confirmed for real on your next audit: the five GEO cards should fill in as they work.

---

## Persist and resume Agents Teams sessions

### Context

A team session cannot be reopened. `stdio-to-ws` starts a fresh bridge per WebSocket, so a page reload, a reconnect, or switching agents and back loses everything: `demo/teams-acp/index.ts` advertises `loadSession: false`, keeps sessions in a `Map` under a `randomUUID`, and holds the supervisor's `messages` only in memory. The demo then refuses to reuse the session ("This session ended when the connection to the agent closed…"). The teammates panel is lost with it.

The same problem was already solved for the agy bridge (`demo/agy-acp/history.ts`), which lists sessions from what the CLI stored and replays a transcript into `session/update`s on load. Teams need the same, except **nothing is stored today** — so the server has to write the history itself.

What already helps:

- Every session owns a directory: `notesDir = <workspace>/.teams/<sessionId>`, holding the shared `notes/`. That is the natural home for its history, and `.teams/` is gitignored.
- The server already sends every piece of the UI as an ACP `session/update`: supervisor text, teammate `tool_call`s, and the teammate deltas tagged with `use-acp/teammate` (`demo/lib/teammates.ts`).
- LangChain can serialize the supervisor's own messages: `mapChatMessagesToStoredMessages` / `mapStoredMessagesToChatMessages` from `@langchain/core/messages`.

### Approach

**Record what is sent, replay it on load.** The session's own update stream is exactly what both the chat and the Teammates panel are built from, so persisting it restores both without a second format to keep in sync.

#### 1. Session storage (`demo/teams-acp/session-store.ts`, new)

Per session, inside its existing directory:

- `session.json` — `{ id, teamId, workspace, createdAt, updatedAt, title }`. The title is the first user message, shortened, as `demo/agy-acp/history.ts` does for agy.
- `events.jsonl` — one `SessionUpdate` per line, appended as it is sent.
- `messages.json` — the supervisor's LangChain messages after each turn, through `mapChatMessagesToStoredMessages`, so a resumed supervisor keeps its own context rather than only replaying visuals.

The module stays pure where it can be tested: `sessionTitle(text)`, `toStored`/`fromStored` for messages, `parseEvents(text)` tolerating a truncated last line (a kill mid-write), and `sessionInfo(record, cwd)` for listing. Writes are append-only and the store is opened per session, mirroring `AgyProcess`'s narrow surface.

#### 2. Writing it (`demo/teams-acp/index.ts`)

- `newSession` creates the directory and `session.json`.
- `#notify` (every update already funnels through it) also appends to `events.jsonl`, so recording cannot drift from what the client saw.
- After each turn, save the messages and bump `updatedAt`; set the title from the first user prompt.
- A team switch is already announced as an update, so it is recorded; `teamId` is updated too, and a resumed session comes back on the team it was left on.

#### 3. Listing and loading

- `initialize` advertises `loadSession: true` and `sessionCapabilities: { list: {} }`.
- `listSessions` scans `<workspace>/.teams/*/session.json`, newest first, skipping sessions with no user message, and returns `SessionInfo` with `title` and `updatedAt`.
- `loadSession` reads the record, rebuilds the `Team` for its `teamId` against the same `notesDir` (so the shared notes are still there), restores the supervisor's messages, and replays `events.jsonl` through `sessionUpdate`. Replaying the teammate-tagged updates rebuilds the panel; replaying the chat chunks rebuilds the conversation. A missing directory throws `resourceNotFound`.
- Teammate deltas are replayed as they were recorded, so a resumed session shows each teammate's streamed output, not just its final answer.

#### 4. Cost control while replaying

Replay is local file reading and notifications only: no model is called, and no teammate is contacted.

### Verification

1. `pnpm test` — new tests for `sessionTitle`, message round-tripping, `parseEvents` (including a truncated final line), `sessionInfo` listing/ordering, and that a replayed event stream feeds `teammateStates` (`demo/lib/teammates.ts`) back into the same panel state.
2. `pnpm lint`, `npx tsc --noEmit -p demo`, `pnpm typecheck`, `pnpm demo`.
3. **Offline load**: write a synthetic session directory in a temp dir, point the server at it, and confirm `session/list` shows it and `session/load` replays the updates — no model called.
4. **One cheap live run**: a prompt that tells the supervisor not to delegate, so only the local OmniRoute gateway is used and no teammate runs. Then close the connection, reconnect with a fresh process, and confirm the session lists, loads with its chat intact, and answers a follow-up that depends on the first turn.
5. In the demo: reload the page mid-session and reopen it from the sidebar.
