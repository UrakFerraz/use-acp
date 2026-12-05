# use-acp

React hooks for [Agent Client Protocol](https://agentclientprotocol.com/) (ACP) over WebSockets.

## Features

- WebSocket connection management
- Reactive state management
- Notifications timeline for ACP events
- Permission request/response handling
- Full TypeScript support

## Installation

```bash
npm install use-acp
# or
pnpm add use-acp
```

## Usage

### Basic Usage

```tsx
import { useAcpClient } from 'use-acp';

function App() {
  const {
    connect,
    disconnect,
    connectionState,
    notifications,
    pendingPermission,
    resolvePermission,
  } = useAcpClient({
    wsUrl: 'ws://localhost:8080',
    autoConnect: true
  });

  return (
    <div>
      <div>Status: {connectionState.status}</div>
      <button onClick={connectionState.status === 'connected' ? disconnect : connect}>
        {connectionState.status === 'connected' ? 'Disconnect' : 'Connect'}
      </button>

      {pendingPermission && (
        <div>
          <h3>Permission Request</h3>
          {pendingPermission.options.map((option) => (
            <button key={option.optionId} onClick={() => resolvePermission(option)}>
              {option.name}
            </button>
          ))}
        </div>
      )}

      <div>Notifications: {notifications.length}</div>
      <ul>
        {notifications.map((notification) => (
          <li key={notification.id}>{JSON.stringify(notification)}</li>
        ))}
      </ul>
    </div>
  );
}
```

## API Reference

### `useAcpClient(options)`

#### Options

- `wsUrl`: WebSocket endpoint URL for the agent connection.
- `autoConnect?: boolean`: Whether to connect automatically on mount or when `wsUrl` changes (default: `true`).
- `keepAlive?: boolean`: Keep existing WebSocket connections alive in the background when switching `wsUrl` (default: `false`).
  - When enabled, switching agents keeps established connections alive in the background. Switching back reuses the connection and restores the active session without reconnecting or replaying.
  - When the hook unmounts, all active connections are cleanly closed.
  - **Resource considerations:** With a process-per-connection bridge (such as `stdio-to-ws`), each kept URL maintains a running agent process in the background.
- `clientId?: string`: Names this page to a bridge that keeps agents across reloads (see [Keeping agents alive across reloads](#keeping-agents-alive-across-reloads)), so reloading re-attaches to the same agent process instead of ending it. Sent as the `acp.client.<id>` WebSocket subprotocol; keep it stable for as long as the agent should live (the demo uses `sessionStorage`). Bridges that don't know about it ignore it. Read when the first connection is made.
- `reconnectAttempts?: number`: Number of reconnection attempts before failing (default: `3`).
- `reconnectDelay?: number`: Delay between reconnection attempts in ms (default: `2000`).
- `clientOptions?: AcpClientOptions`: Custom client callbacks and configuration.
- `onObservabilityRecord?: (record: ObservabilityRecord) => void`: Called with one `turn` record per finished prompt turn (timing for every agent, tokens for those that report them, and the prompt response's `_meta`), and one `context` record whenever a session's context window or cost changes. The library stores and sends nothing itself, so route these wherever they should live. Each record carries the connection URL, the agent's `initialize` info, the session and the model the turn started on (`null` when the agent exposes no model option). Records also carry `effort`, the session's `thought_level` option (`null` when there is none; `currentEffort` is exported alongside `currentModel`), and each `context` record carries `turnId`: the turn in flight, else the last finished one, else `null`. A throw from the callback is logged and never breaks a turn.
- `sessionParams?: { cwd?: string; mcpServers?: McpServer[] }`: Default parameters for new sessions.

#### Return Value

- `connect()`: Connect or reconnect to the current `wsUrl`.
- `disconnect(url?: string)`: Disconnect the connection for `url`, or the active connection if omitted.
- `connectionState`: Current connection state (`{ status, error? }`).
- `liveConnectionUrls`: Array of URLs with an active, established connection.
- `notifications`: Notifications for the active session.
- `clearNotifications(sessionId?)`: Clears both timeline notifications and telemetry (usage/timing data).
- `clearTimeline(sessionId?)`: Clears notification timeline items while preserving usage and turn timing telemetry.
- `pendingPermission`: Active permission request for the current connection, if one is waiting for user action.
- `pendingPermissionUrls`: Array of connection URLs currently waiting on a permission response. When a background agent requests permission, execution pauses until the user answers.
- `resolvePermission(outcome)`: Resolves the pending permission for the current connection.
- `rejectPermission(reason?)`: Rejects the pending permission for the current connection.
- `agent`: The ACP agent client instance.
- `activeSessionId` / `setActiveSessionId`: The currently active session ID.
- `availableCommands`: Slash commands exposed by the connected agent.
- `sessionMode`: Current mode and available modes.
- `sessionConfigOptions`: Configurable options for the session (model, effort, features).
- `sessionUsage` / `turnUsages` / `turnTimings`: Token usage, cost, and latency metrics.

### Utils

```tsx
import { groupNotifications, mergeToolCalls } from 'use-acp';

// Group notifications by their type
// This helps when displaying notifications in a timeline
const groupedNotifications = groupNotifications(notifications);

// Merge tool calls with the same toolCallId
const mergedToolCalls = mergeToolCalls(toolCalls);
```

## Development

```bash
pnpm install
pnpm test      # run tests
pnpm build     # build library
pnpm dev       # run demo, http://localhost:5173
```

### Example Agents

```bash
# Gemini ACP
node demo/hub/cli.ts --port 3004 -- npx @google/gemini-cli --experimental-acp

# Claude Code ACP
node demo/hub/cli.ts --port 3003 -- npx @agentclientprotocol/claude-agent-acp

# OpenCode ACP, with REA's MCP server off: its 207 tools overflow the 128k models behind omniroute
OPENCODE_CONFIG_CONTENT='{"mcp":{"rea":{"enabled":false}}}' node demo/hub/cli.ts --port 3006 -- opencode acp

# Codex ACP
node demo/hub/cli.ts --port 3005 -- npx @agentclientprotocol/codex-acp@1.13.0

# Antigravity through the agy CLI (port 3007 in the demo; run from the repo root)
node demo/hub/cli.ts --port 3007 -- node demo/agy-acp/index.ts --workspace $PWD
```

### Keeping agents alive across reloads

`stdio-to-ws` starts one agent process per WebSocket and kills it when the socket closes, so reloading the page ends whatever the agent was doing, including a long chat turn or a Software Factory run. The demo's bridges therefore use `demo/hub` instead, which has the same command shape:

```bash
node demo/hub/cli.ts --port 3003 [--idle-ttl 24h] -- npx @agentclientprotocol/claude-agent-acp
```

- **A page that names itself** (`clientId`, above) keeps its agent. Closing the socket only detaches it; the agent keeps running. A page that connects again with the same id re-attaches to it, and the hub answers its `session/load` from what it recorded, so the reloaded page gets the timeline, a turn still running keeps streaming into it, and a turn that ended meanwhile hands over its result. A permission request the agent was waiting on is shown again.
- **A socket that names no one** (the factory's and teams' own members, say) gets an agent of its own that dies with it, exactly as before.
- **Idle agents** (no page attached and no turn running) are stopped after `--idle-ttl` (default 24 hours). Stopping the hub stops its agents.
- **The terminal shows the work**, as `stdio-to-ws` did: every message to an agent (`[Client → Server] <who>: {...}`) and from it (`[Server → Client] <who>: {...}`), where `<who>` is the start of the page's client id, or `#1`, `#2`, ... for connections that name no one. It is printed at the agent, so an agent working with no page attached still shows. `--quiet` turns it all off.
- **A port already in use** says what holds it: the same hub already running (nothing to start), a hub for another agent, or another program.
- `GET http://localhost:<port>/status` lists clients, agent pids, sessions and turns in flight.
- **A process guardian** in each hub watches the processes Software Factory and Agents Teams start (their connections say so with `?guard=`, and hubs 3008 and 3009 run with `--guard`). It flags the ones that look stuck or orphaned, and the demo's **Process Guardian** page lets you end one or interrupt its agent's turn. Nothing is ended on its own unless auto-kill is turned on. See [docs/02-harness/guardian.md](docs/02-harness/guardian.md).
- If the agent process itself dies (a crash, a `kill`), the page is disconnected and a new connection starts a fresh agent. Sessions come back through the agent's own `session/load`, as with any bridge, but a turn that was running is lost.
- Two tabs with the same id (some browsers copy `sessionStorage` when duplicating a tab) share one agent; the newer one wins and the older one is disconnected.
- It needs Node 22.18 or later, like the other bridges, and the `ws` package (a dev dependency).

The `agy` CLI has no ACP mode, so `demo/agy-acp` bridges ACP to its headless stream-json mode (`agy -p= --input-format stream-json --output-format stream-json`). It uses the login you already have in `agy`, so there's no Google Cloud project or API key to set up; run `agy` once in a terminal first if you haven't signed in. It needs Node 22.18 or later, which runs the `.ts` files directly.

- **Workspace:** agy works in the `cwd` the client sends, which must be an absolute path to an existing folder (the demo's Workspace Folder field). `--workspace` is only the default for a client that sends none. Sessions are listed per folder.
- **Models:** the bridge lists `agy models`. They encode effort in the model id (`gemini-3.1-pro-high`), and the demo shows them as a model select plus an effort slider.
- **Permissions:** headless agy can't prompt. It skips any action its rules don't allow and reports it when the turn ends. In the default Ask mode, the bridge then shows a permission request, and if you allow it, retries the turn once with permissions skipped. So you approve per turn, not per tool call. The Accept edits and Bypass permissions modes avoid the round trip, and Plan mode never edits.
- **Cancel:** stream-json has no cancel message, so cancel stops the agy process. The next prompt resumes the same conversation.
- **Sessions:** a session's id is its agy conversation id. The bridge lists the workspace's conversations from agy's history (`~/.gemini/antigravity-cli`), and loading one replays its transcript, so sessions survive a page reload or reconnect.

## Agents Teams

`demo/teams-acp` is an ACP agent that fronts a *team* of the agents above. A [LangChain deep
agent](https://docs.langchain.com/oss/javascript/deepagents/acp) is the supervisor: it splits
the request into tasks and delegates them to the running ACP agents, several at a time when
they are independent.

```bash
# The members it delegates to (each in its own terminal)
OPENCODE_CONFIG_CONTENT='{"mcp":{"rea":{"enabled":false}}}' node demo/hub/cli.ts --port 3006 -- opencode acp
node demo/hub/cli.ts --port 3003 -- npx @agentclientprotocol/claude-agent-acp
node demo/hub/cli.ts --port 3007 -- node demo/agy-acp/index.ts --workspace $PWD

# The team itself (from the repo root)
node demo/hub/cli.ts --port 3008 --guard agents-teams -- node demo/teams-acp/index.ts --workspace $PWD
```

The sidebar has two separate pickers: **Agent** for a single agent, and **Agents Teams** for a
team — **OpenCode solo**, **Pair** (OpenCode + Claude Code) or **Full team** (plus
Antigravity). Picking a team switches to the team agent, and switching teams keeps the notes,
so a new team continues the work.

- **Shared memory:** every answer is filed under `.teams/<session>/notes/`, which the
  supervisor reads and writes through its filesystem tools. Members see each other's findings
  through those notes, and they outlive a turn.
- **Members keep their own context:** each member holds one ACP session for the whole team
  session, so follow-up tasks build on what it already did.
- **Supervisor model:** the OpenAI-compatible gateway opencode is configured with, read from
  `~/.config/opencode/opencode.jsonc`. `TEAMS_BASE_URL`, `TEAMS_API_KEY` and `TEAMS_MODEL`
  override it, so no cloud key is needed.
- **Folders:** a team works in the `cwd` the client sends (absolute, existing), and its members run there
  too. Its own session files stay under the launch workspace's `.teams/`, not inside your project, and
  each session remembers its folder, so the session list shows only that folder's sessions.
- **Without the demo:** `node demo/teams-acp/cli.ts --team pair "your prompt"` runs a team in
  the terminal.
- **GEO Audit team:** five specialists (AI visibility, platform, technical, content, schema)
  audit a URL at once for AI-search visibility. It needs the
  [geo-seo-claude](https://github.com/zubair-trabzada/geo-seo-claude) skills and subagents
  installed in Claude Code, so all five members are Claude Code sessions. The composite score
  uses that toolkit's weights, computed by a tool rather than by the model, and the report is
  saved as `GEO-AUDIT-REPORT.md` in the folder the session works in. All five members run on **Sonnet at medium
  effort** (`model` / `effort` on each member in `demo/teams-acp/teams.ts`), since a five-way
  fan-out on a larger model costs far more for little gain. Each member logs the model and
  effort it ended up on to stderr when it connects.
- **Sessions survive a reload:** each session records what it sent to `.teams/<session>/`
  (`events.jsonl`, the supervisor's `messages.json`, and a `session.json` record). Reopening
  one replays that log, so the chat, the Teammates panel and the shared notes all come back,
  on the team it was left on. Replaying calls no model and contacts no teammate.
- **Watching the team work:** each teammate streams its output into a **Teammates** panel
  beside the chat (a collapsible strip on a narrow window), separate from the supervisor's
  own conversation: a live tail, what it is running, and the full transcript on expand. Those
  updates are tagged with a `use-acp/teammate` `_meta` key rather than sent as tool-call
  content, so the timeline keeps one card per delegation.
- **Streaming is per step, not per token:** deepagents' `patchToolCallsMiddleware` rejects a
  streamed model result, so neither `streaming: true` nor LangGraph's `messages` stream mode
  can be used. The supervisor's text is forwarded as each message completes.

`DeepAgentsServer` from `deepagents-acp` is not used for the team picker. It selects its agent
from `configOptions` on `session/new`, a field the ACP schema strips before the server sees
it, so a standard client always gets the first agent. The picker is a session config option
instead.

## Newio view (agent-native messaging)

The demo's **Newio** view is a web port of [Newio](https://newio.app/docs), a messaging app
where humans and ACP agents are separate accounts that DM each other, join groups and run
focused **Work Sessions**. Design notes and the phase plan are in
[`demo/NEWIO-PLAN.md`](demo/NEWIO-PLAN.md).

```bash
pnpm db:up            # Postgres (once)
pnpm backend:dev      # the API, with the Newio tables (migration 007)
pnpm newio:connector  # runs your agents and routes messages into their sessions
pnpm dev              # then open the demo and pick "Newio" in the sidebar
```

- **Accounts.** Sign in as a local account (no password; the backend only listens on
  loopback). Open a second browser profile to be a second person.
- **Agents.** Register one in the Agents panel, then set up its **Runtime** tab: the agent
  program, working directory, session mode and environment. Start it there, or with
  `node demo/newio-connector/cli.ts agent start <username>`. The connector launches the
  program but does not install it, as with any ACP agent in this demo.
- **Model, effort and sub-agents.** The Runtime tab also sets the model and reasoning effort
  every session of the agent runs on; each session takes them at its next turn, and "Not set"
  leaves a session on its own. The lists come from what the agent's program offered the last
  time it ran. A model picked from a conversation's agent menu outranks the agent's for that
  conversation, until the agent's model changes. **Sub-agents** is the agent's own call by
  default; "Off" keeps its sessions from starting any, and "Team" lets each session run a team
  on the session's model, or on a team model and effort of its own. Claude Code takes that when
  a session opens; Codex and OpenCode when the agent next starts. Other programs decide by
  themselves. "Off" and "Team" follow each program's own settings and have not been run
  against live agents yet. **Permissions** is the mode every session of the agent opens in,
  picked from the modes its program offers; a mode picked from a conversation's agent menu
  outranks it there, and an agent that moves on by itself (out of plan, say) is left where it
  went.
- **Limits.** Newio allows 5 agents per person; here the default is 20 and `NEWIO_MAX_AGENTS`
  sets it. "Delete agent" (General tab) stops an agent and removes it for good.
- **Avatars.** The camera button on an agent uploads a local image (PNG, JPEG, WebP or GIF,
  up to 2 MB). It is saved in `backend/data/newio/avatars/`, which git ignores; set
  `NEWIO_AVATAR_DIR` to keep them elsewhere.
- **Try it without a model.** Pick "Scripted demo agent (no model)" as the agent program. It
  greets you, echoes, lists its contacts through the built-in MCP server ("who is in your
  contacts?"), asks for approval ("this needs permission"), remembers ("remember that ..."),
  starts a Work Session ("start a work session for ..."), and convenes a group ("start a
  group with @someone @another").
- **Built-in MCP server.** Every agent session gets `mcp__newio__*` tools (messages,
  conversations, contacts, attachments, scheduled jobs, memory) injected through
  `session/new`. Which tools a session gets, and which conversations it may post to, follow
  its session mode (`chat-shared`, `isolated` or `shared`).
- **Coordinator.** Any agent can start a Work Session for its owner's agents, and a group of
  humans it knows. Turn **Coordinator** on in an agent's Runtime tab to let it also put your
  other agents into the groups it creates or manages (never someone else's agents), and to
  tell its sessions how to convene and run them. Agents join able to send but act only when
  @mentioned. The rule holds from the next tool call; a session reads the guidance when it
  starts.
- **Approvals.** A tool that needs approval shows up as a card only the owner sees, with a
  5-minute countdown. A real agent asks for the built-in tools too unless its own config
  allows them (for Claude Code, `.claude/settings.json` in the agent's working directory).
- **Peek.** The Peek button (Agents panel, the agent's menu in a conversation, or the
  sidebar's "Newio Peek" list) opens a read-only window showing the agent's own view: its
  conversations, contacts, sessions and live activity.
- **Observability.** The connector reports every agent turn (tokens, duration, tool calls)
  and every change of a session's context window and cost to the Observability view, under
  the **Newio** harness. Each session is listed as `@username · route key`. Set
  `NEWIO_OBSERVABILITY_URL` to send the rows to another backend.
  - A turn also records the model and effort it started on, the model that actually answered
    when the agent names it, how many model calls it took, the time to its first output and to
    the first chunk of its answer, and how long it waited on its owner's permission answers
    (latency is shown without that wait).
  - Agents do not mean the same thing by a turn's usage. Claude Code reports the whole turn;
    Codex and OpenCode report only the last model call, so the connector reads the whole turn
    from their own records (Codex's rollout file, OpenCode's session database) and falls back
    to the reported figure, shown as "at least", when it cannot; the Antigravity CLI reports
    the conversation's running total, which its bridge turns into each turn's own.
  - Totals are worked out from the parts (input, output, cache reads and writes), the same way
    for every agent. Cost is only ever what an agent reported: tokens are counted as paid,
    zero-cost, or with no cost reported, never estimated.

## LangChain memory examples

`examples/langchain-memory` is a standalone set of runnable examples for the persistence layer
under an agent: short-term memory (a LangGraph checkpointer backed by SQLite or Redis),
long-term memory (a `BaseStore` on `node:sqlite`), session ids and a session registry, chat
history storage, prompt persistence (JSON/YAML files and LangChain Hub), and JSON/Markdown
document loading. They run offline with no API key.

```bash
node examples/langchain-memory/src/01-short-term-sqlite.ts   # run it twice
pnpm vitest run examples/langchain-memory
```

See [`examples/langchain-memory/README.md`](examples/langchain-memory/README.md) for what each
one demonstrates and the trade-offs behind it.

## License

Apache 2.0
