# Keep agents running in the background when switching agents

## How to run this plan

This file is meant to be executed later, by you or by a fresh agent session. It stands on its own: every file
path, decision and check you need is here. Work through the stages in order. Each stage should leave
`pnpm test`, `pnpm typecheck` and `pnpm lint:ci` green before you start the next. When all stages are done,
fill in **What was built** at the bottom, the way `7a51325` did for `demo/OBSERVABILITY-PLAN.md`.

Line numbers were accurate at `30ed1e5` on `feat/agents-teams`. If the code has moved, find the symbol named
next to each line number.

## Context

When you switch agents in the demo (e.g. OpenCode → Claude Code), the agent you left is **killed mid-turn**.
Claude Code writes `[Request interrupted by user]` into that session, and the client logs
`JsonRpcError: ACP connection closed`. The goal: the previous agent and its sessions keep running in the
background while you work with another agent.

### Root cause (verified live with a CDP recording of the demo and `pgrep` on the bridges)

- `stdio-to-ws`, the bridge behind every agent port (3003 Claude Code, 3006 opencode, 3007 agy, 3008 Agents
  Teams), spawns **one agent process per WebSocket connection** and calls `child.kill()` when that socket
  closes. See `handleWebSocketConnection` in
  `~/.npm/_npx/<hash>/node_modules/stdio-to-ws/dist/stdio-to-ws.js`.
- `useAcpClient`'s auto-connect effect (`src/hooks/use-acp-client.ts:356-373`) runs `teardown(connectedUrl)`
  whenever `wsUrl` changes. `teardown` (`:311-326`) closes the socket and discards the whole
  `MultiWebSocketManager`, so the bridge kills the agent. At any moment, only the agent currently on screen has
  a live child process.
- No `session/cancel` is sent. The interrupt comes purely from the transport dropping: every pending JSON-RPC
  request is rejected with `Error("ACP connection closed")` by the SDK (`@agentclientprotocol/sdk`
  `dist/jsonrpc.js`, `close()`).
- Commit `9e28652` added that close **on purpose**, to stop leaking a socket and an agent process on every
  switch. This plan does not revert it. It makes keeping connections alive **intentional, opt-in and bounded**.

### What already exists and should be reused

- `MultiWebSocketManager` (`src/connection/websocket-manager.ts:23-93`) keys sockets by URL, holds several at
  once, and returns the existing streams for an already-connected URL (tests added in `30ed1e5`).
- The store (`src/state/atoms.ts`) keeps `connections: Record<ConnectionUrl, Connection>` per URL. Everything
  conversational (notifications, modes, config options, usage, timings) is keyed by `sessionId`, so a background
  agent's `session/update`s already land in the right bucket (`addNotification`, `atoms.ts:199-225`).
- `openTurnIndex(timings)` (`src/state/timing.ts:20-24`) already tells, per session, whether a turn is in
  flight.
- `removeConnection(url)` (`atoms.ts:134-147`) exists but nothing calls it.

### Decisions

1. **Scope:** every agent the user opens stays connected until they disconnect it or reload the page. There is
   no idle timeout.
2. **API:** a new opt-in `keepAlive` option on `useAcpClient`, off by default. Current `use-acp@0.2.x` users see
   no change. The demo turns it on.
3. **Demo UI:** background turns keep streaming, and switching back restores the timeline with no
   `session/load` replay. Each agent gets a live / working / needs-permission indicator and its own Disconnect.
4. **Adjacent defects fixed here:** misattributed background events, dead-connection detection, and resume
   wiping telemetry.
5. **Out of scope:** how `[Request interrupted by user]` renders. It arrives as a `user_message_chunk`, shows up
   as a user bubble, and on replay gets glued onto the previous user message
   (`demo/components/timeline-components.tsx:383-388`).

### Known limit (document it in the README)

A background agent that asks for permission (Claude Code in "Manual" mode) **pauses until the user answers**.
The indicator makes this visible. Auto-approving is not acceptable.

---

## Stage 1: Stop clobbering the socket handlers (dead-connection detection)

**Defect:** `createWebSocketReadableStream` (`src/components/streams.ts:41-59`) assigns `ws.onmessage`,
`ws.onclose` and `ws.onerror` when the socket opens. That overwrites `WebSocketManager`'s own handlers
(`websocket-manager.ts:137-159`). As a result, an **established** socket that drops is never noticed: the store
stays `"connected"`, `onError` never fires and `attemptReconnect` never runs. The existing reconnect tests only
cover sockets that fail *before* opening. With several background connections, a dead agent would look alive.

- `createWebSocketReadableStream`: use `ws.addEventListener("message" | "close" | "error", …)` instead of
  assigning `on*`, so the manager's handlers survive.
- `WebSocketManager`: when an **established** socket closes by itself (still `this.ws === ws`, and it had
  opened), report `status: "disconnected"` with `error: "Connection to the agent closed"`, and **do not
  auto-reconnect**. With stdio-to-ws, a reconnect is a brand-new agent process that knows none of the sessions,
  and the `ClientSideConnection` would still be bound to the dead streams. Keep today's retry for sockets that
  fail *before* opening; the existing tests pin that behaviour.
- `src/__tests__/websocket-manager.test.ts`: make `FakeWebSocket` support `addEventListener` and dispatch to
  both listeners and `on*`.

## Stage 2: `keepAlive` in `useAcpClient` (`src/hooks/use-acp-client.ts`)

- Add `UseAcpClientOptions.keepAlive?: boolean` (default `false`), with a doc comment on the cost: with a
  process-per-connection bridge, every kept URL is a live agent process.
- Replace the single-slot refs (`multiWsManagerRef`, `acpClientRef`, and the single `pendingPermission` and
  `availableCommands`) with a per-URL map that lives as long as the hook:

  ```ts
  interface LiveConnection {
    agent: ListeningAgent;
    client: AcpClient;
    pendingPermission: IdentifiedPermissionRequest | null;
    availableCommands: AvailableCommand[];
    lastSessionId: SessionId | null;       // restored when the user switches back
    promptingSessions: Set<SessionId>;     // turns in flight on this connection
  }
  const connectionsRef = useRef(new Map<ConnectionUrl, LiveConnection>());
  ```

  Keep one `MultiWebSocketManager` for as long as the hook is mounted. With `keepAlive`, don't null it on a
  URL change.
- `connect()`:
  - If `wsUrl` already has a live entry, call `setActiveConnection(wsUrl)` and `setAgent(entry.agent)`, restore
    `availableCommands`, `pendingPermission` and **`activeSessionId = entry.lastSessionId`**, then return.
  - **Never** build a second `ClientSideConnection` on the same URL. `MultiWebSocketManager.connect` returns the
    same `ReadableStream`, and it is already locked by the first `ndJsonStream`.
  - Otherwise, build the stack as today and store the entry. Keep the "torn down while connecting" guard, but
    key it on the entry, not on `multiWsManagerRef.current !== manager`.
- Auto-connect effect (`:356-373`):
  - With `keepAlive`, cleanup on a `wsUrl` change only records `lastSessionId` for the URL being left. Nothing
    is closed. Don't call `setActiveSessionId(null)` when the new URL is already live.
  - With `keepAlive`, **unmount closes every connection**, because the owner is gone.
  - Without `keepAlive`: keep today's code path **exactly** as it is. This is the regression guard for `9e28652`.
- `disconnect(url?: ConnectionUrl)`: fix the declared return type (`:55` says `() => void`, but the
  implementation takes a URL). Closing one URL means: reject its pending permission deferred, delete its entry,
  call `useAcpStore.getState().removeConnection(url)`, and end its open turns (Stage 3). `disconnect()` with no
  argument closes the active URL.
- When the manager reports an unprompted `"disconnected"` for a URL (from Stage 1), drop that entry the same
  way. The next time that agent is selected or prompted, `connect()` builds a fresh stack, and the demo's
  `ensureSessionLive` reloads the session through `session/load`.
- New return fields (additive):
  - `liveConnectionUrls: ConnectionUrl[]`
  - `pendingPermissionUrls: ConnectionUrl[]`, the connections waiting on a permission answer
  - `clearTimeline(sessionId)`, from Stage 4

  `pendingPermission`, `resolvePermission` and `rejectPermission` keep their meaning for the **active**
  connection, but resolve against **that entry's** `AcpClient`. Today they go through `acpClientRef.current`,
  which with several connections could be the wrong client.
- Put the new types in `src/client/types.ts`, export the public ones from `src/index.ts`, and update the inline
  export snapshot in `src/__tests__/index.test.ts`.

## Stage 3: Attribute events to the right connection and session

- `src/client/acp-client.ts`: widen `on_rpc_error` to
  `(error: JsonRpcError, context: { method: string; sessionId?: SessionId }) => void`. Give `handleCatchRpcError`
  the request params (`handleCatchRpcError("prompt", params)`) and forward `params.sessionId` when there is one.
  Existing one-argument handlers keep compiling and working.
- Hook `on_rpc_error` (`use-acp-client.ts:296-305`): call `endTurnTiming(context.sessionId, { error })`. Today it
  uses an `activeSessionId` captured when `connect()` ran. The effect has just set that to `null`, so in practice
  a failed turn never closes; it lingers until the next prompt marks it `interrupted`.
- `on_prompt_start` / `on_prompt_response` and the error path: keep `entry.promptingSessions` up to date, and set
  `entry.lastSessionId`. Also set `lastSessionId` in `on_newSession_response` and `on_loadSession_response`.
- `src/state/atoms.ts` `addNotification(notification, sessionId?)`: accept an explicit target session. In the
  hook, `handleConnectionStateChange(state, url)` and `handleError(error, url)` send their events to **that
  URL's** `lastSessionId`. If it has none, drop the event, as today. Today these go to the global
  `activeSessionId`, so a background agent's connection noise and errors land in the foreground chat.
  `session_notification`s keep routing by their own `sessionId`.
- When a connection drops or is disconnected, end every turn in its `promptingSessions` with
  `{ error: "Connection to the agent closed" }`.

## Stage 4: Resume keeps telemetry

`clearNotifications(sessionId)` (`atoms.ts:227-240`) also calls `clearUsageData`. `ensureSessionLive`
(`demo/acp-demo.tsx:217-236`) calls it before every `session/load`, so reopening a session throws away its token,
cost and latency history.

- Add a store action `clearTimeline(sessionId)` that removes notifications only.
- `clearNotifications` keeps its current meaning, "clear the chat and its telemetry", which "Clear chat" relies on.
- Expose `clearTimeline` from the hook, and use it in `ensureSessionLive`.

## Stage 5: Demo

### `demo/acp-demo.tsx`

- Pass `keepAlive: true` to `useAcpClient` (`:126`).
- Key the per-connection liveness state by agent: `liveSessionIds`, `liveCapabilities` and `liveAuthMethods`
  (`:98-103`) become `Record<agentId, …>`.
- The connection sync effect (`:153-210`) currently resets everything and runs `initialize` and `listSessions` on
  every `acp` identity change. Run it only for an `acp` instance it has not seen before; track seen instances in
  a `WeakSet<Agent>`. Returning to a live agent must not reset its state or trigger a replay.
- `handleAgentChange` (`:498-505`): stop calling `setActiveSessionId(null)`, since the hook now restores the
  agent's last session. Keep `lastSessionByAgentRef` and `pendingRestoreRef` only for agents that are not live,
  i.e. the reconnect path.
- **Working state per session:** `isPrompting` (the `useAsync` loading flag, `:359`) is one global boolean, so
  after a switch the composer and timeline would show the new agent as working. For the active session, derive
  it with `openTurnIndex(turnTimings) !== -1` and pass that to `ChatComposer` and as `isAgentWorking` (around
  `:685` and `:720`). Keep `useAsync` for `promptError` only.
- The existing Disconnect button (`:622`) calls `disconnect(wsUrl)`, which closes only the current agent.

### `demo/components/app-sidebar.tsx`

- Agent `Select` items (`:191-205`) get a status dot: grey for not connected, green for live (from
  `useAcpStore((s) => s.connections)[agent.wsUrl]`), a spinner when one of its sessions has an open turn, and
  amber when it is waiting for a permission (`pendingPermissionUrls`). Show the same spinner and amber marker on
  session-list rows.
- A small "Disconnect" action for each live agent that is not selected, calling `disconnect(agent.wsUrl)`.
- Read the store through selectors (`useAcpStore((s) => s.turnTimings)`), not the whole store. The unselected
  `useAcpStore()` call at `use-acp-client.ts:122` already re-renders on every notification.

### `README.md`

Document `keepAlive`: what it does, that with a process-per-connection bridge like `stdio-to-ws` each kept URL
is a live agent process, the new return fields, and that a background agent asking for permission pauses until
the user answers.

## Stage 6: Verification

### Automated

Run `pnpm test`, `pnpm typecheck` and `pnpm lint:ci`; all must pass. The coverage gate covers `src/**`.

- `websocket-manager.test.ts`:
  - An established socket that drops reports `disconnected` with an error and does **not** reconnect.
  - The stream adapter no longer replaces the manager's handlers.
  - The existing retry-before-open tests still pass.
- New `src/__tests__/use-acp-client.test.ts`. `@testing-library` is not installed, so write a small `renderHook`
  helper on `react-dom/client` plus `act` from `react` in jsdom, and reuse `FakeWebSocket`. Cases:
  - Without `keepAlive`, changing `wsUrl` closes the old socket (regression guard for `9e28652`).
  - With `keepAlive`, changing `wsUrl` leaves the old socket open. Switching back reuses the **same** `agent`
    instance and socket (one socket per URL) and restores that URL's `activeSessionId`.
  - A background URL's `session/update` lands in its own session bucket, and its connection error lands in its
    own `lastSessionId`, not the foreground one.
  - A background permission request does not replace the foreground `pendingPermission`. It appears in
    `pendingPermissionUrls` and resolves against its own client.
  - `on_rpc_error` for a prompt closes the turn on `params.sessionId`.
  - Dropping a background connection ends its open turns with an error and removes it from
    `liveConnectionUrls`.
  - `disconnect(url)` closes only that URL. Unmounting closes all of them.
- `usage-state.test.ts`: `clearTimeline` keeps usage and timings, and `clearNotifications` still clears both.

### Manual, end to end

Prerequisites: the four bridges are running (`ss -ltnp | grep -E '300[3678]'`), and `pnpm dev` serves
`http://localhost:5173/use-acp/`. Watch traffic in Chrome DevTools → Network → **WS**. To find each bridge's
agent process, get the bridge PID from `ss -ltnp`, then run `pgrep -P <bridge pid> -a`.

1. On Claude Code, send a long prompt (e.g. a web search). While it is still running, switch to OpenCode.
2. `pgrep -P` shows a live child under **both** the 3003 and 3006 bridges. The 3003 socket in DevTools stays
   open.
3. The sidebar shows Claude Code as working. Switch back: the timeline is complete, there is no `session/load`
   request, and there is no `[Request interrupted by user]`.
4. In Manual mode, make a background Claude Code turn ask for permission. The sidebar shows amber. Switch to it,
   answer, and the turn finishes.
5. Kill one agent child by hand (`kill <child pid>`). Its dot goes grey, its open turn shows an error, and
   selecting it again reconnects and reloads the session.
6. Use the per-agent Disconnect: only that agent's child process exits.
7. Reload the page: every socket closes, and no bridge has children left.

---

## What was built

Implemented the complete plan across Stages 1 through 6 on branch `feat/stay-alive-sessions-persistence`:

1. **Stage 1: Dead-connection detection & WebSocket stream isolation**
   - In [`src/components/streams.ts`](file:///home/urak/dev/use-acp/src/components/streams.ts), changed `createWebSocketReadableStream` to attach `message`, `close`, and `error` listeners using `addEventListener` instead of setting `ws.on*` properties directly. Added safe `try/catch` handlers for stream closing.
   - In [`src/connection/websocket-manager.ts`](file:///home/urak/dev/use-acp/src/connection/websocket-manager.ts), tracked `hasOpened` per connection so that an established WebSocket closing by itself reports `{ status: "disconnected", error: "Connection to the agent closed" }` without retrying or reconnecting.
   - In [`src/__tests__/websocket-manager.test.ts`](file:///home/urak/dev/use-acp/src/__tests__/websocket-manager.test.ts), extended `FakeWebSocket` with `addEventListener`/`removeEventListener` support and added tests for dropped established connections and handler preservation.

2. **Stage 2: `keepAlive` connection management & multi-connection tracking**
   - In [`src/client/types.ts`](file:///home/urak/dev/use-acp/src/client/types.ts) and [`src/index.ts`](file:///home/urak/dev/use-acp/src/index.ts), defined and exported `IdentifiedPermissionRequest`, `PermissionRequestId`, and `RpcErrorContext`.
   - In [`src/hooks/use-acp-client.ts`](file:///home/urak/dev/use-acp/src/hooks/use-acp-client.ts), added `keepAlive?: boolean` option (default `false`). Replaced single-slot refs with `connectionsRef = useRef<Map<ConnectionUrl, LiveConnection>>()`. Added `liveConnectionUrls` and `pendingPermissionUrls` return arrays.
   - Reused established connections when switching back to a live URL: sets active connection and agent, restores commands, permissions, and `lastSessionId`.
   - Guaranteed full cleanup: unmounting closes all connections when `keepAlive` is enabled. `disconnect(url?)` or socket closure cleans up that connection entry, rejects its pending permission deferred, and closes in-flight turns.

3. **Stage 3: Per-connection & per-session event and error routing**
   - In [`src/client/acp-client.ts`](file:///home/urak/dev/use-acp/src/client/acp-client.ts), widened `on_rpc_error` callback to `(error, context: { method, sessionId? }) => void` and passed request parameters into `handleCatchRpcError`.
   - In [`src/state/atoms.ts`](file:///home/urak/dev/use-acp/src/state/atoms.ts), updated `addNotification` to accept `targetSessionId?: SessionId`. Hook connection state changes and errors target the originating connection's `lastSessionId` rather than the active session ID.
   - In [`src/hooks/use-acp-client.ts`](file:///home/urak/dev/use-acp/src/hooks/use-acp-client.ts), tracked in-flight `promptingSessions` per connection, closed turns on RPC error, and closed all in-flight turns with `{ error: "Connection to the agent closed" }` on socket drop or disconnect.

4. **Stage 4: Resume keeps telemetry**
   - In [`src/state/atoms.ts`](file:///home/urak/dev/use-acp/src/state/atoms.ts), added `clearTimeline(sessionId?)` store action that removes timeline notifications while preserving session usage, turn usages, and turn timings. `clearNotifications` preserves its original behavior of clearing both timeline and usage data.
   - In [`src/hooks/use-acp-client.ts`](file:///home/urak/dev/use-acp/src/hooks/use-acp-client.ts), exposed `clearTimeline(sessionId?)`.
   - In [`src/__tests__/usage-state.test.ts`](file:///home/urak/dev/use-acp/src/__tests__/usage-state.test.ts), added tests verifying `clearTimeline` retains usage and timing data.

5. **Stage 5: Demo UI integration & Documentation**
   - In [`demo/acp-demo.tsx`](file:///home/urak/dev/use-acp/demo/acp-demo.tsx), enabled `keepAlive: true`. Keyed `liveSessionIds`, `liveCapabilities`, and `liveAuthMethods` per agent. Used `seenAgentsRef = useRef(new WeakSet<object>())` to run `initialize` and `listSessions` only once per connection instance. Updated `ensureSessionLive` to use `clearTimeline`. Derived active session working state using `openTurnIndex(turnTimings[activeSessionId] ?? []) !== -1`. Preserved active sessions on switch.
   - In [`demo/components/app-sidebar.tsx`](file:///home/urak/dev/use-acp/demo/components/app-sidebar.tsx), subscribed via fine-grained store selectors. Added agent status indicators (grey for disconnected, green for live, spinner for open turns, amber for pending permissions). Added per-agent Disconnect buttons for background connections both inside the Select dropdown and in a background connections panel. Added status markers to session-list rows.
   - In [`README.md`](file:///home/urak/dev/use-acp/README.md), documented `keepAlive` option, resource implications, background process management, pause behavior during background permissions, and new return fields.

6. **Stage 6: Verification & Test Suite**
   - Added [`src/__tests__/use-acp-client.test.ts`](file:///home/urak/dev/use-acp/src/__tests__/use-acp-client.test.ts) testing `useAcpClient` with `keepAlive` enabled/disabled, connection reuse, event isolation, background permission handling, and clean unmount teardown.
   - All 27 test files and 274 tests pass (`pnpm test`).
   - Clean TypeScript check (`pnpm typecheck`).
   - Clean Biome lint and format check (`pnpm lint:ci`).
   - Clean library build (`pnpm build`).
