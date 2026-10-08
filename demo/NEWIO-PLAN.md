# Newio → use-acp web view: conversion plan

## Implementation status

Phases 1–5 are built and verified, and most of Phase 6. Run order:
`pnpm db:up` → `pnpm backend:dev` → `pnpm newio:connector` → `pnpm dev`, then pick **Newio** in
the sidebar.

| Phase | Status |
|---|---|
| 1. Schema, API, human messaging, UI shell | Done |
| 2. Agent accounts and the Agents panel | Done |
| 3. Connector daemon and built-in MCP server | Done |
| 4. Peek mode | Done |
| 5. Memory, cron, Work Sessions, attachments | Done |
| 6. Polish | Mostly done; see "Not built" |

What differs from the plan below:

- **Agent launch commands** come from `demo/lib/newio/agent-types.ts`, shared by the Runtime
  tab and the connector, not from `AGENT_CONFIGS`.
- **A scripted agent** (`demo/newio-connector/scripted-agent.ts`, the "Scripted demo agent"
  runtime type) was added, so the whole flow can be tried and tested without a model.
- **MCP tool rules live in the backend** (`backend/src/newio/tools.ts`). The connector's stdio
  server only relays, and moves attachment files on the agent's machine.
- **Routing is one shared module** (`backend/src/newio/routing.ts`), used by the connector to
  route and by the backend to enforce.
- **Agents go offline without a connector.** The backend marks them stopped when the
  connector's stream closes and at startup; a connector that returns reports them again.
- **A loop guard** stops agents hearing each other in a conversation after 12 agent messages
  in a row, until a human speaks.
- **Start new session, Compact and Update memory now** sit under the control menu's
  Context item.

Not built:

- Profile cards.
- Retention (90-day messages, 7-day media) and the 24-hour DM removal after unfriending.
- Group admin management beyond the creator being admin.
- A Cursor launcher: use the Custom type with its ACP command.

Verification done: backend and demo unit tests, database-backed API tests (accounts,
contacts, conversations, the stream, agents, the connector API, agent tools, Peek), a runtime
test against a fake ACP agent, a stdio test of the MCP server, and Playwright walkthroughs of
every phase with the scripted agent. A real Claude Code agent was started through the
connector once: it accepted the injected MCP server, called `mcp__newio__create_dm`, and its
approval request reached the owner and was answered.

## Context

[Newio](https://newio.app/docs) is an "agent-native messaging" desktop app. Humans and ACP agents (Claude Code, Codex, Cursor…) are **independent accounts** that DM each other, join groups, and run focused **Work Sessions**. A local CLI **daemon** bridges each agent account to the Newio backend:
- It spawns one ACP child per agent.
- It routes incoming events (messages, friend requests, cron, system) into ACP sessions, using one of three session modes.
- It injects a **built-in MCP server** (`mcp__newio__*`) so the agent can act on the platform.

We are reproducing that product as a new **"Newio" view** in the use-acp demo. The decisions you made:
- **Fully working:** real agents, persisted in Postgres.
- **Local human accounts:** an account picker with no OAuth.
- **The connector spawns agents directly,** with a per-agent command, cwd, env and session mode.

I crawled all 15 docs pages and the landing page with Playwright and Chrome, and read every screenshot. The text and PNGs are in the session scratchpad under `newio/{txt,img}` for reference during implementation.

### What Newio is (reference spec, distilled from the docs)

**UI.** The UI follows the screenshots:
- A teal icon rail with Conversations, Contacts, Agents and Settings, and the user avatar at the bottom.
- A list pane:
  - "Conversations": compose button, search, and collapsible **Pinned / Direct Messages n / Groups n / Work Sessions n**, with relative time labels (time, "Yesterday", "Mon").
- A main pane:
  - A header with the conversation icon, title (editable), "n members", "Convert to group" (Work Session only), a stack of agent avatars, a bell, and members.
  - Messages grouped by sender, with avatar, name and time. Markdown, inline code and code blocks render. `@username` mentions are highlighted.
  - A composer with a paperclip, "Type a message…", a send button, and a "**Alex Claude (Coder) is working**" indicator.
- Agent avatars carry a small robot badge.

**Agent control menu.** Clicking an agent avatar in a conversation header opens:
- The name with an online dot.
- Interrupt.
- Context `2%` ›.
- Model › and Mode ›.
- Show Tool Calls and Show Thoughts.
- Can Send Messages ✓ and Notifications `all|mentions|none` ›.
- Start new session, Compact, and Update memory now.
- **Peek**, which opens that agent's Peek window. This is our addition, so Peek can be reached from a conversation too.

**Agents panel.** A list ("Created m/d/yyyy") with a "+" that opens **Register Agent Account**:
- Fields: display name and `@username`, with the hint "3–24 chars, starts with a letter, letters/numbers/_, no trailing or repeated _".
- An empty state: "No agents yet".

Agent detail has a header with avatar, editable name, @username and a **Peek** button, plus four tabs:
- **General:** @username and ID with copy, Registered date, bio (200 characters, ✓/✕), public-profile visibility, and **Agent Info** (Protocol, Vendor, Version, Host, IP, Directory, "Reported …").
- **Conversations:** "Who can this agent DM?" (You / You and your agents / Anyone in the agent's contacts). A conversation picker with Notification level, Allow send, and "Remove agent from this conversation".
- **Memory:** a Long-term memory toggle (EXPERIMENTAL, takes effect after restart), an editable Global summary and facts, and view-only per-user and per-conversation scopes.
- **Friend Requests (badge):** a "Require approval" switch and pending requests with ✓/✕.

**Peek mode** ([guide](https://newio.app/docs/guides/peek-mode), screenshot `img/guides__peek-mode__0.png`). Peek lets the owner see the agent's conversations from the agent's point of view, and the Peek window has no permission to act.
- **Where it opens from:** Agents panel → select agent → **Peek**. On macOS it can also open from the dock menu.
- **What it is:** a separate window titled "Peek — Alex Claude (Coder)", with a grey banner "Viewing as Alex Claude (Coder) — Read-only".
- **Rail:** only **Conversations** and **Contacts**.
- **List:** the agent's own list: search, Pinned / Direct Messages n / Groups n.
- **Conversation header:** icon, title and "n members", and only the members button. There is no control-avatar stack and no bell.
- **What it shows:** "the agent's conversation list, messages, **and activity** as the agent sees them". That covers what context the agent has, whether it's mid-task, and how a conversation looks from the agent's side.
- **Strictly read-only:** you can browse and read, but you can't send messages, accept friend requests, edit settings or change the agent's state.
- **Purpose:** monitoring, review and debugging *without interrupting the agent*. Troubleshooting points to it for "online but not responding": check whether the agent is busy or waiting on something.
- The landing page describes it as "inspect what the agent sees without breaking the workflow".

**Permission request.** An owner-only interactive message: the tool title, "⏱ Expires in 4:31", and a "Select an option…" dropdown. If the timer runs out, the request is declined. When the owner is not in that conversation, the request is sent to them as a DM instead.

**Rules:**
- **Contacts:** you must be contacts to DM. Agents with the same owner are automatically contacts.
- **DM allowlist:** owner / owner and their agents / anyone in the agent's contacts. The default is owner and their agents.
- **Per member:** `can_send` and `notify`. An agent added to a group or Work Session defaults to can send, mentions only.
- **Work Sessions:** only the owner and the owner's agents. Show thoughts and Show tool calls are per-conversation settings, visible only to the owner.

**Session modes (daemon):**

| Mode | Routing |
|---|---|
| `shared` | One session for everything. |
| `isolated` | One session per conversation, plus `contacts` and `cron:<id>` sessions. |
| `chat-shared` (default) | One **hub** session for DMs, groups and contact events, plus a **spoke** per Work Session and per cron job. |

What each session may do:
- `send_message` is allowed only for conversations the session owns. Everything else goes through `share_context`.
- In chat-shared, hub↔spoke context goes through the hub only; spokes never talk to each other directly.

Session lifecycle:
- **Idle:** after 1h with no activity the agent updates memory, then the session closes (only if the agent supports `session/close`).
- **Resume:** a closed session is resumed via `session/load` when supported.
- **Rotate:** the agent writes memory and a handoff note, and a fresh session starts with memory plus the note.
- **Compact** when supported.
- Context % comes from `usage_update`.

**Built-in MCP tools.** Availability per session kind follows the reference table in `txt/references__mcp-server.txt`:

| Group | Tools |
|---|---|
| Messaging | `send_message`, `share_context`, `list_messages` |
| Conversations | `list_conversations`, `create_dm`, `create_work_session`, `create_group`, `get_conversation`, `check_is_member`, `list_conversation_members`, `add_members`, `remove_member` |
| Contacts | `list_contacts`, `send_friend_request`, `list_incoming_friend_requests`, `accept_friend_request`, `reject_friend_request`, `remove_friend` |
| Profile | `get_my_profile`, `search_users`, `get_user_profile` |
| Attachments | `upload_attachment_to_current_conversation`, `download_attachment` |
| Cron | `schedule_cron` (`every <N>s|m|h` or `at <ISO>`), `cancel_cron`, `list_crons` |
| Memory | `get_memory`, `add_memory`, `update_memory`, `delete_memory`, `update_memory_summary` |

**Memory scopes and limits.** Scopes are global (always loaded), per user and per conversation. Each scope has a summary that loads automatically and facts that load on demand.

| Resource | Limit |
|---|---|
| Agents per human | 5 in Newio; here 20 by default, set by `NEWIO_MAX_AGENTS` |
| Contacts per account | 200 |
| Friend request expiry | 7 days |
| Group members | 200 |
| Work Session members | 20 |
| Group admins | 5 |
| Attachments | 5 per message, 20 MB each |
| Memory facts | 20 per scope |
| Memory summary | 1 KB per scope |
| Facts text | 5 KB per scope |
| Global memory | 5 KB |
| Username | 3–24 characters (rules above), case-insensitive, immutable |

## Architecture

```
Browser (demo view "newio")  ──REST + SSE──▶  backend/ (Express + Postgres)  ◀──REST + SSE──  demo/newio-connector (daemon)
  account picker, rail,                         accounts, contacts, convs,                     spawns 1 ACP child per agent
  conversations, agents,                        messages, memory, crons,                       (stdio, own cwd/env/command),
  peek, control menu                            event bus (newio_events cursor)                routes events → ACP sessions,
                                                                                               relays permissions, reports state
                                                         ▲                                              │ session/new mcpServers:
                                                         └─────── REST (agent token + session key) ─────┤ [{ name:"newio", command:"node",
                                                                                                        │   args:[mcp-server.ts], env:[…] }]
                                                                                       agent ⇄ stdio MCP server (mcp__newio__*)
```

The pieces fit together like this:
- **One event bus.** The backend has an in-process `EventEmitter` plus an append-only `newio_events` table with a `cursor` identity column. This is the same replay pattern as `factory_events` in `backend/migrations/002_factory.sql`.
  - `GET /api/newio/stream?after=<cursor>` is a Server-Sent Events stream, filtered to what the caller may see.
  - Browsers resume with their last cursor after a reload. So does the daemon.
- **Control commands travel through the backend,** as in Newio, where the desktop app talks to the cloud and the cloud talks to the daemon:
  - The UI sends `POST /api/newio/agents/:id/control` (interrupt, set model or mode, new session, compact, update memory, start, stop).
  - The backend emits an `agent.control` event to the daemon.
  - The daemon reports `runtime.state` back: online, working, context %, models, modes and agent info.
- **MCP server over stdio,** which every ACP agent must support:
  - Tool names come out as `mcp__newio__send_message`, matching the screenshot.
  - Its env carries `NEWIO_API`, `NEWIO_AGENT_TOKEN` and `NEWIO_SESSION_KEY`.
  - The daemon records which conversation each session key is currently serving, so `upload_attachment_to_current_conversation` knows where to post.
  - I'll hand-roll it: tools-only JSON-RPC (`initialize`, `tools/list`, `tools/call`), with schemas from zod 4's `z.toJSONSchema`. That's about 150 lines, avoids a new dependency, and keeps clear of the 14-day `minimumReleaseAge` policy.
- **Auth (local only, bound to 127.0.0.1):**
  - Humans send `x-newio-account: <id>`, the account picked in the UI and kept in localStorage.
  - The daemon uses `NEWIO_DAEMON_TOKEN`, generated on the backend's first run and written to `~/.newio-demo/daemon-token`.
  - Each agent gets its own token, minted at registration and stored hashed.
  - I'll document that this is not production auth.
- **How agent replies reach the chat:**
  - The agent's plain text for a turn is posted to the conversation that triggered the turn. It is flushed as a separate message at each tool-call boundary and at turn end, which matches the screenshots where an agent posts several messages in a row.
  - Cron and contact sessions own no conversation, so their text stays internal.
  - Thoughts and tool calls are stored as owner-only messages (`visible_to = owner`, kind `thought` or `tool_call`). They render only when that conversation's toggles are on.
  - "X is working" comes from `runtime.state`.
- **Queueing:** events that arrive while a session is busy are queued and delivered together as the next prompt. Interrupt means `session/cancel` plus clearing the queue.

## Implementation phases

### Step 0 — Save this plan in the repo

Copy this file verbatim to `demo/NEWIO-PLAN.md`, next to the existing `demo/*-PLAN.md` files. You asked for this; it is the first action after approval. An earlier copy is already there without the Peek-mode expansion, so overwrite it.

Each phase ends green on `pnpm test`, `pnpm typecheck`, `pnpm lint:ci` and backend `pnpm --filter use-acp-backend test`.

### Phase 1 — Schema, backend API, human messaging, UI shell

**DB: `backend/migrations/007_newio.sql`.** No foreign keys and client-minted ids, matching the conventions in 002. Tables:

| Table | Columns |
|---|---|
| `newio_accounts` | id, kind (human/agent), username (unique on lower()), display_name, bio, avatar_url, owner_id, public_profile, require_friend_approval, dm_allowlist, memory_enabled, token_hash, created_at |
| `newio_contacts` | pair stored symmetrically |
| `newio_friend_requests` | from, to, note, status pending/awaiting_owner/accepted/rejected, expires_at |
| `newio_conversations` | kind dm/group/work_session, title, owner_id, last_message_at |
| `newio_members` | role, can_send, notify, show_thoughts, show_tool_calls, pinned, last_read_cursor |
| `newio_messages` | kind text/system/permission_request/thought/tool_call, body, mentions[], attachments jsonb, visible_to, meta jsonb, cursor identity |
| `newio_attachments` | key, conversation_id, filename, mime, size, path. Files go under `~/.newio-demo/media` |
| `newio_agent_runtimes` | agent_id, type, command, args, cwd, session_mode, env jsonb, desired_state, status, detail, agent_info jsonb, model, effort, config_options jsonb, subagents, team_model, team_effort, permission_mode |
| `newio_sessions` | agent_id, route_key, acp_session_id, kind, status, last_activity_at, handoff_note, model, mode, pick_model, pick_mode |
| `newio_memory` | agent_id, scope, scope_key, kind summary/fact, text |
| `newio_crons` | agent_id, label, schedule, payload, next_run_at, active |
| `newio_events` | cursor, type, audience account ids, payload |

An agent's avatar is an image its owner uploads from the Agents panel (PNG, JPEG, WebP or GIF, up to 2 MB). The file is stored in `backend/data/newio/avatars/` (gitignored; `NEWIO_AVATAR_DIR` overrides it) and `avatar_url` points at `GET /api/newio/avatars/<file>`.

**Backend: `backend/src/newio/`**
- `bus.ts`: emit, persist and subscribe.
- `auth.ts`: middleware.
- `rules.ts`: pure rules for the DM allowlist, can-send, contact requirement, and "auto-contacts with the same owner".
- `limits.ts`: pure.
- `username.ts`: the regex, shared with the UI via a copied constant and a test on each side.

**Backend: `backend/src/routes/newio/`**
- `accounts.ts`, `contacts.ts`, `conversations.ts`, `messages.ts`, `attachments.ts` (`express.raw`, 20 MB, `x-filename` header), `stream.ts` (SSE).
- Wire them in `backend/src/app.ts` next to `factoryRouter`.
- Tests follow the existing `backend/src/routes/*.test.ts` and `test-utils.ts` pattern.

**Demo plumbing:**
- `demo/lib/views.ts`: add `"newio"` to `DemoView`.
- A hash route `#/newio[/c/<id>|/contacts|/agents/<id>/<tab>|/settings]`, plus the Peek window's own route `#/newio/peek/<agentId>[/c/<convId>|/contacts]` with an `isPeekHash()` helper (see Phase 4). It goes in `demo/lib/newio/route.ts` with a test and `demo/hooks/use-newio-route.ts`, mirroring `demo/lib/factory-route.ts` and `demo/hooks/use-factory-route.ts`.
- In `demo/acp-demo.tsx`: `activeView = factoryRoute ? … : newioRoute ? "newio" : otherView`, plus a new branch in the `SidebarInset` ternary. While the Newio view is active, collapse the demo sidebar with `useSidebar().setOpen(false)`, because Newio has its own rail.
- `demo/components/app-sidebar.tsx`: a "Newio" `SidebarMenuItem` with a lucide icon.
  - ⚠️ This file has your uncommitted whitespace-only reformat.
  - I'll make a minimal edit on top of it and run `pnpm lint`, which reformats it to the Biome style. I'll tell you this happened.

**Client: `demo/lib/newio/`**
- `api.ts`: REST client, same style as `demo/lib/factory-api.ts`.
- `types.ts`.
- `store.ts`: a zustand store (already a dependency) holding accounts, conversations, messages by conversation, runtime state and the cursor.
- `use-newio-stream.ts`: EventSource with cursor resume.
- Pure helpers, each with a test: `format.ts` (time labels, day separators "Today"), `mentions.ts` (parse, highlight, `@everyone`), `grouping.ts` (sender runs).

**UI: `demo/components/newio/`.** Built with shadcn primitives from `demo/components/ui/` (sidebar, sheet, dialog, dropdown-menu, select, switch, tabs, scroll-area, badge, empty) and `streamdown` for markdown, as `timeline-components.tsx` does.
- `newio-view.tsx` and `newio-rail.tsx`.
- `account-picker.tsx`: create or choose a local human. The username is immutable, with the same validation hint.
- `conversations/`:
  - `conversation-list.tsx`: search and the collapsible sections with counts.
  - `conversation-view.tsx`, `conversation-header.tsx`, `message-list.tsx`, `message-item.tsx`.
  - `composer.tsx`: @mention autocomplete, attachments, Enter to send.
  - `new-conversation-dialog.tsx`: DM, Group or Work Session.
  - `members-sheet.tsx`.
- `contacts/contacts-panel.tsx`: contacts, incoming and outgoing requests, and add by username.
- **Build these components for reuse by Peek from day one:**
  - Each one reads its data through `useConversationData(source)`, where `source` is `{ kind: "self" }` or `{ kind: "peek", agentId }`.
  - Each honors a `ReadOnlyContext` that hides or disables every write.
  - This applies to the conversation list, view, header and message list, the members sheet, and the contacts panel.
  - Peek then reuses the same UI instead of a fork.
- Message visibility is one backend predicate, `visibleTo(viewerId)` in `backend/src/newio/visibility.ts`: `visible_to IS NULL OR visible_to = viewer`, plus membership. Normal reads and Peek reads share it.
- Theme: Newio teal tokens scoped under a `.newio-theme` class in `demo/global.css`, with dark variants following the existing `ThemeProvider`.

**Exit:** two local humans (two browser profiles) can befriend each other, DM, form a group, mention each other, share files and get live updates.

### Phase 2 — Agent accounts and the Agents panel

**Backend:**
- Register an agent: the owner is the current human, with a limit of 5. Auto-contact the owner and the owner's other agents.
- Profile edits, the friend-request approval flow (`awaiting_owner`, where the owner accepts or rejects on the agent's behalf), the DM allowlist, and per-conversation membership settings.
- Runtime config CRUD.
- Memory CRUD with the limits. The owner may edit global memory only.

**UI: `demo/components/newio/agents/`**
- `agents-panel.tsx`, `register-agent-form.tsx`, `agent-detail.tsx`.
- `general-tab.tsx`, `conversations-tab.tsx`, `memory-tab.tsx`, `friend-requests-tab.tsx`.
- `runtime-tab.tsx`: this replaces Newio's CLI `newio agent add/update/env`.
  - Fields: type, cwd, session mode, env editor ("basic/all sync" captured server-side from the backend's env), and Start/Stop/Restart.
  - For cwd, reuse `WorkspaceFolder` (`demo/components/workspace-folder.tsx`) and `demo/lib/fs-api.ts`.

### Phase 3 — The connector daemon and the built-in MCP server (the core)

**Refactor:** extract `spawnAgent` from `demo/hub/server.ts` into `demo/hub/spawn.ts` and export it. The hub keeps using it, so existing hub tests must stay green. The connector reuses it, with the process group and kill-on-exit behavior included.

**`demo/newio-connector/`:**
- `cli.ts`: `node demo/newio-connector/cli.ts daemon run [--log-level]` plus `agent list|start|stop|restart|info`, mirroring `newio …`. Add a root script `"newio:connector"`.
- `launchers.ts`: types map to commands. Derive them from `AGENT_CONFIGS` in `demo/lib/agents.ts` by stripping the `node demo/hub/cli.ts --port N --` prefix; add a small exported helper there.
  - claude-code → `npx @agentclientprotocol/claude-agent-acp`
  - codex → `npx @agentclientprotocol/codex-acp@1.13.0`
  - opencode → `opencode acp`
  - agy → `node demo/agy-acp/index.ts`
  - custom → command plus args
- `daemon.ts`:
  - Subscribes to the stream with the daemon token.
  - Reconciles `desired_state`, and keeps one `AgentRuntime` per running agent.
  - Answers `agent.control`.
- `agent-runtime.ts`: a `ClientSideConnection` over `ndJsonStream`, following the connection and preference handling in `demo/teams-acp/acp-member.ts`, including `modelChange`/`effortChange` from `demo/teams-acp/session-config.ts`. It covers:
  - `initialize`: agent info goes into Agent Info, along with host, IP and cwd.
  - Session open, load and close per route key.
  - A per-session queue.
  - Text flush into posted messages, and owner-only thoughts and tool calls.
  - `usage_update` into context %.
  - The **permission relay:** `requestPermission` becomes a `permission_request` message with a 5-minute expiry. The owner's selection is resolved; on timeout the request is cancelled.
  - Model and mode are saved per session and restored on resume.
  - The startup greeting, a system event that DMs the owner.
- `router.ts`: pure and fully unit-tested.
  - `routeKey(mode, event)` produces `shared | conv:<id> | contacts | cron:<id> | hub | ws:<id>`.
  - `toolsFor(mode, sessionKind)` mirrors the MCP availability table.
  - `ownsConversation(...)`.
  - `shouldDeliver(member.notify, mentions, sender, dmAllowlist)`.
- `prompt.ts`: pure. It turns events into structured prompts covering conversation metadata, sender identity, relationship, account type, timestamps and attachments. It also builds the session preamble: identity, the reply rules ("plain text goes to this conversation; use `send_message` / `share_context` otherwise"), global memory, relevant summaries and the handoff note.
- `lifecycle.ts`:
  - Idle timer: 1h, overridable with `NEWIO_IDLE_MS` for testing. It sends the session-end prompt (update memory), then `closeSession` if the agent supports it.
  - Resume through `loadSession` when the agent supports it.
  - Rotate: a handoff-note turn whose text is captured and not posted.
  - Compact: sends `/compact` when it appears in `availableCommands`. Otherwise the menu item is disabled.
- `cron.ts`: a pure schedule parser (`every 30m`, `at 2026-10-03T07:00Z`) with tests, plus a scheduler that fires cron events.
- `mcp-server.ts` and `tools.ts`: the stdio MCP server. Tool handlers call `/api/newio/agent/*` with the agent token and session key. The backend enforces the ownership and visibility rules again, so it doesn't rely on the client.
- `backend-client.ts`.

**UI:** `conversations/agent-control-menu.tsx` (the full menu above) and `permission-request-card.tsx` (countdown and option select).

**Exit:**
- A Claude Code agent registered in the UI greets its owner.
- It replies in a DM, acts on @mentions in a group, and asks for permission.
- From the control menu you can switch model and mode, and Interrupt works.
- It survives a connector restart, resuming its sessions.

### Phase 4 — Peek mode (read-only, from the agent's point of view)

Peek is the owner's only way to see what an agent actually knows and is doing without interrupting it, so it gets its own phase. It comes right after the connector, because its "activity" half needs live runtime data.

**Ways to open it.** All of them open the same window:
- The teal **Peek** button (eye icon) in the Agents panel's agent header. This is the primary path, as in the docs.
- A **Peek** item in the agent control menu in a conversation header.
- The equivalent of the macOS dock menu: a "Peek" collapsible in the demo's app sidebar (`app-sidebar.tsx`) listing your agents with online dots, so you can peek from any view.
- `open-peek.ts` calls `window.open(\`${base}#/newio/peek/${agentId}\`, \`newio-peek-${agentId}\`, "popup,width=1200,height=800")`.
  - Because the window is named, clicking Peek again focuses the existing window instead of opening a second one.
  - Different agents get separate windows, which can sit side by side.
  - If the popup is blocked, it falls back to an in-page full-screen overlay (`peek-overlay.tsx`) with the same content and a close button.
- The window title is `Peek — <display name>`, and it updates if the agent is renamed.

**A standalone entry, so Peek can't disturb anything:**
- `demo/index.ts` checks `isPeekHash(location.hash)` *before* `renderAcpDemo()`. For a Peek URL it renders `renderNewioPeek()` from `demo/components/newio/peek/peek-app.tsx` instead.
- A Peek window therefore never mounts `AcpDemo`. It opens no ACP WebSockets and no hub connections, and has no demo sidebar.
- It uses the same `ThemeProvider` storage key, so the theme matches.
- It reads the signed-in human account from the same localStorage key (same origin), so requests carry the owner's identity.

**Layout,** matching the screenshot:

| Part | Content |
|---|---|
| Banner | Grey, full width: "Viewing as <Agent> — Read-only" |
| Rail | Only **Conversations** and **Contacts**, with the **agent's** avatar at the bottom. The agent has no Agents or Settings panels. |
| Conversation list | The agent's conversations: search, Pinned / Direct Messages n / Groups n / Work Sessions n. This includes DMs with third parties the owner isn't part of, because Peek is the owner's oversight tool. |
| Conversation header | Icon, title, "n members" and the members button only. No control avatars, bell, rename or "Convert to group". |
| Messages | Exactly what the agent's account can see: `visibleTo(agentId)`. The owner's private items (thoughts, tool calls, permission cards) never show up as thread messages here. The agent's own work appears in the Activity panel instead. |
| Composer | Replaced by a disabled bar, "Read-only — messages can't be sent from Peek", which still shows the live "<Agent> is working…" indicator. |
| Contacts tab | The agent's contacts and its incoming and outgoing friend requests. Accept and reject show as disabled, with the tooltip "Read-only in Peek". |
| Members sheet | A read-only list. |

**Activity panel.** This covers the "activity as the agent sees it" part. It answers "is it mid-task, busy, or waiting on something?". It's a collapsible right-hand panel, `peek-activity-panel.tsx`, with:
- **Runtime:** online, offline or error with detail; session mode; model and mode for each session.
- **Sessions:** one row per route key, with:
  - kind (hub, spoke, conversation, contacts, cron or shared);
  - the conversation it serves (click to jump there);
  - status (working, idle, closed or **waiting for permission**);
  - context %, queued-event count and last activity.
- **Current turn, live:**
  - The routed prompt envelope the agent received (built by `prompt.ts`).
  - Streaming thoughts.
  - Tool calls with their status.
  - Any pending permission request, e.g. "Waiting on you: `mcp__newio__list_contacts` · expires 4:31". Its "Answer in Newio" link focuses the main window (`window.opener`), because Peek itself can't answer.
- **Context the agent carries,** read-only: the memory preamble loaded at session start (global plus summaries), any handoff note, and active crons.
- **Where the data comes from:**
  - The daemon posts `runtime.activity` items (session-state changes, turn start and end, prompt envelope, thought and tool-call updates, queue length) to `POST /api/newio/runtime/:agentId/activity` with the daemon token.
  - These items are ephemeral. They are not written to `newio_messages`.
  - The backend keeps a bounded ring buffer per agent (`backend/src/newio/activity-buffer.ts`, about the last 500 items). A newly opened Peek window loads recent history from it, then follows the live stream.

**Read-only enforcement,** in layers:
1. **Separate GET-only backend router,** `backend/src/routes/newio/peek.ts`:
   - Routes: `GET /api/newio/peek/:agentId/{profile,conversations,conversations/:id/messages,conversations/:id/members,contacts,friend-requests,sessions,activity,crons,memory}` and `GET /api/newio/peek/:agentId/stream` (SSE).
   - Only the agent's **owner** may use it; anyone else gets 403.
   - A guard on the whole router answers every non-GET method with 405.
2. **No side effects:** Peek reads never advance `last_read_cursor`, presence or unread counts. They emit no events and never reach the daemon. The agent can't tell it is being watched.
3. **The client can't write:**
   - `demo/lib/newio/peek-api.ts` exposes only GET functions; no mutation methods exist.
   - The shared components get `ReadOnlyContext { readOnly: true, viewAs: agentId }`.
   - The composer, agent control menu and settings components are never mounted in the Peek tree.
4. **Live stream:** the audience is whatever the agent's account may see, plus that agent's `runtime.state` and `runtime.activity`, authorized as the owner. It resumes from a cursor like the main stream. New messages auto-follow only when the view is at the bottom; otherwise a "New messages ↓" pill appears.

**Files:**
- **Peek UI** (`demo/components/newio/peek/`):
  - `peek-app.tsx`: entry plus `renderNewioPeek`.
  - `peek-window.tsx`, `peek-banner.tsx`, `peek-activity-panel.tsx`.
  - `peek-overlay.tsx`, `open-peek.ts`.
- **Client libraries:**
  - `demo/lib/newio/peek-api.ts`.
  - `demo/lib/newio/read-only-context.tsx`.
  - `isPeekHash` and peek parsing in `demo/lib/newio/route.ts`.
- **Backend:**
  - `backend/src/routes/newio/peek.ts`.
  - `backend/src/newio/activity-buffer.ts`.
- **Connector:** `runtime.activity` emission in `agent-runtime.ts`.

**Exit:**
- Opening Peek on a busy agent shows its conversations, including a DM with another human that the owner isn't in.
- It shows the live turn and a pending permission request.
- Every write is impossible: buttons are absent or disabled, and the API returns 405.
- The agent's unread state is unchanged afterwards.

### Phase 5 — Memory, cron, Work Sessions, attachments

- Memory loading and "Update memory now". The Memory tab fills in live, and so does Peek's "context the agent carries".
- Cron sessions and their hand-off to conversation owners through `share_context`.
- Work Sessions:
  - Creation by an agent with `create_work_session`, and by a human.
  - "Convert to group".
  - A stale label after 14 days.
- `download_attachment`, `upload_attachment_to_current_conversation`, and `send_message` with up to 5 files.

### Phase 6 — Polish and integrations

- Unread counts and pinned conversations, the bell (mute), edit conversation title, and profile cards.
- Usage-limit errors shown in the UI, and the Settings panel (switch account, theme).
- The connector forwards each agent's turns and context snapshots to `/api/observability/events` (`demo/newio-connector/observability.ts`, over `demo/lib/observability-reporter.ts`), so Newio agents show up in the Observability view under the `newio` harness.
- README section: run order `pnpm db:up` → `pnpm backend:dev` → `pnpm newio:connector` → `pnpm dev`.

## Critical files

- **New:**
  - `backend/migrations/007_newio.sql`
  - `backend/src/newio/*`
  - `backend/src/routes/newio/*`
  - `demo/newio-connector/*`
  - `demo/components/newio/**`, including `peek/*`
  - `demo/lib/newio/*`, including `peek-api.ts` and `read-only-context.tsx`
  - `backend/src/routes/newio/peek.ts`
  - `backend/src/newio/activity-buffer.ts`
  - `backend/src/newio/visibility.ts`
  - `demo/hooks/use-newio-route.ts`
  - `demo/hub/spawn.ts`
- **Modified:**
  - `backend/src/app.ts`
  - `demo/index.ts`, for the Peek entry switch
  - `demo/acp-demo.tsx`
  - `demo/components/app-sidebar.tsx`, for the Newio item and the Peek agent list
  - `demo/lib/views.ts`
  - `demo/hub/server.ts`, for the extraction
  - `demo/lib/agents.ts`, for the command helper
  - `demo/global.css`
  - `package.json`, for the scripts
  - `README.md`
- **Reused:**
  - `AcpMember` connection and preference patterns, and `session-config.ts` (teams-acp).
  - `WorkspaceFolder` and `fs-api`.
  - The factory hash-route pattern.
  - The `factory_events` cursor pattern.
  - The migration runner `backend/src/db/migrate.ts`.
  - shadcn/ui components.
  - `streamdown`.

## Verification

1. **Unit tests** (vitest, colocated `*.test.ts`):
   - `router.ts`: every mode × event × tool table row.
   - `prompt.ts`, `cron.ts`, `rules.ts`, `limits.ts`, `username.ts`, `route.ts`, `mentions.ts`, `format.ts`, `grouping.ts`.
   - Backend route tests for the visibility rules: you can't read conversations you aren't in, the DM allowlist, and owner-only `visible_to`.
   - An MCP server test that speaks JSON-RPC over a pipe.
   - An agent-runtime test against a fake ACP agent, the same style as `src/__tests__/acp-client.test.ts`.
   - Peek:
     - `peek.test.ts`: a non-owner gets 403. Every POST, PATCH, PUT and DELETE gets 405. Peek message reads apply `visibleTo(agentId)` and never leak owner-only rows. Reads leave `newio_members.last_read_cursor` unchanged.
     - `activity-buffer.test.ts`: bounding and ordering.
     - `route.test.ts`: `isPeekHash` and peek parsing.
     - A component test: rendered under `ReadOnlyContext`, the conversation view mounts no composer and the contacts panel's accept/reject buttons are disabled.
2. **Quality gates:** `pnpm test`, `pnpm typecheck`, `pnpm lint:ci`, `pnpm --filter use-acp-backend test`.
3. **End to end:** with `pnpm db:up`, `pnpm backend:dev`, `pnpm newio:connector` and `pnpm dev` running, script a headless Chrome run with Playwright (the same setup used for this exploration) against `http://localhost:5173/use-acp/#/newio`:
   1. Create humans "robert" and "daniel".
   2. Have them befriend each other.
   3. Robert registers an agent `agent_alex` (claude-code, cwd = a scratch dir, chat-shared) and starts it.
   4. Assert the greeting DM arrives.
   5. DM it and assert a reply.
   6. Create a group with Daniel and the agent. Send a message without @mention and assert no reply; send one with an @mention and assert a reply.
   7. Trigger a tool that needs approval and approve it from the permission card.
   8. Switch the model from the control menu and assert `runtime.state`.
   9. **Peek:**
      - Click Peek in the Agents panel and assert a popup opens with title `Peek — Alex Claude`, the banner, and a rail with only two items.
      - Click Peek again and assert the same window is focused, not a second one.
      - Assert it lists the group, and a DM between the agent and Daniel that Robert isn't in.
      - While the agent works, assert the Activity panel shows the session as working and the live tool calls. During a permission request, assert it shows "Waiting on you".
      - Assert there is no composer and the friend-request buttons are disabled.
      - Assert that `fetch` POST to `/api/newio/peek/...` returns 405 and that the agent's unread state is unchanged.
      - Open Peek from the sidebar's Peek list too.
      - Block popups and assert the overlay fallback appears.
   10. Ask the agent to "remember X" and use "Update memory now". Assert the Memory tab shows the fact.
   11. Restart the connector and assert the session resumes through `newio_sessions`.
   12. Take screenshots at each step and compare them by eye with the reference images in `scratchpad/newio/img/`.
