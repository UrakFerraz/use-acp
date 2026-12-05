# Process Guardian for Software Factory and Agents Teams: staged plan

## Context

Agent tool calls (rg, tsc, test runners, scripts) are real OS processes with no timeout. Some never finish and sit holding gigabytes of memory, or outlive their agent as orphans. This is AgentsRoom's "Process Guard" idea: https://agentsroom.dev/pt/features/process-guard. Software Factory and Agents Teams runs are long and unattended, so this is where the problem builds up.

**Scope:** only processes owned by Software Factory or Agents Teams are watched. Chat sessions and the chooser are left alone.

**Decisions made:**
- The guardian lives **in every hub**.
- It **reports by default**. You kill a process or interrupt its agent by hand. Auto-kill is a setting that starts off.
- It gets a **new "Process Guardian" page** in the sidebar, with a red badge.
- It runs on **Linux/WSL2 only** (reads `/proc`). On any other OS it reports `supported: false`.

**Key fact:** factory roles and teams members don't run tools inside hubs 3008 and 3009. `AcpMember` (`demo/teams-acp/acp-member.ts`) opens an *ephemeral* WebSocket to a member hub (3003, 3005, 3006 or 3007), and the stuck processes live under that hub's agent process. So each connection must say where it comes from, and each hub guards only the connections tagged that way.

## Stages

The work is split into 6 stages. Each one is a separate commit (or PR) that leaves the system working. Each ends at a **checkpoint**: tests and lint pass, and I stop for your review before starting the next. The "Design" section below holds the technical details each stage points to.

| # | Stage | Design § | Touches | Visible effect | Checkpoint |
|---|---|---|---|---|---|
| **1** | **Read `/proc` and classify** (pure core, nothing wired in) | §2 `proc.ts`, `classify.ts` | `demo/hub/guardian/` only | none | Unit tests with fake snapshots: tree, CPU rate, stuck/hog/orphan/group, protected, pid reuse. Plus one smoke test that reads the real `/proc` and finds its own pid |
| **2** | **Tag connections** (`?guard=`, `--guard`) | §1 | `acp-member.ts`, `member-pool.ts`, `teams-acp/agent.ts`, `hub/args.ts`, `hub/server.ts`, `hub-core.ts`, `lib/agents.ts` | `GET /status` on each hub lists `guarded[]` | Args and AcpMember tests. A hub test shows a tagged connection appears in `guarded` and an untagged one doesn't. **Manual:** restart the hubs, run a teams prompt, `curl :3003/status` shows `origin: agents-teams` |
| **3** | **Guardian in the hub, report only** | §2 `guardian.ts` (scan, adoption, settings), §3 `GET /guardian`, `POST /guardian/scan` | `demo/hub/guardian/guardian.ts`, `hub/server.ts` | `curl :3003/guardian` shows processes and flags | Hub integration test: a fake agent spawns `sleep`, it is flagged, and an untagged child never appears. **Manual:** a factory/teams run with a lowered limit shows up in `curl` |
| **4** | **Actions in the hub**: kill tree, interrupt, settings | §2 `kill`/`interrupt`/auto-kill, §3 `POST kill/interrupt`, `PUT settings` | `guardian.ts`, `hub/server.ts` | Processes can be ended with `curl` | Integration tests: kill removes the tree, a wrong `startTime` is refused, interrupt writes `session/cancel`, auto-kill (off by default) skips busy processes and `group` |
| **5** | **Backend**: aggregation, proxy, persisted settings | §4 | `backend/src/routes/guardian.ts`, `guardian/contract.ts`, `config.ts`, `app.ts`, migration `020` | `curl :3010/api/guardian` | Route tests with stubbed hubs: merge, offline hub, kill proxy, settings saved and re-pushed after a hub restart. `pnpm --filter use-acp-backend test` |
| **6** | **UI and docs** | §5, §6 | `demo/lib/views.ts`, `acp-demo.tsx`, `app-sidebar.tsx`, `demo/components/guardian/`, `demo/lib/guardian/api.ts`, `demo/hooks/use-guardian.ts`, `docs/` | Process Guardian page, red badge, toast | The full end-to-end run (Verification section) in the browser |

**Rules for each stage:**
- Run `pnpm test`, `pnpm typecheck` and `pnpm lint:ci` (plus the backend tests from stage 5 on) before declaring the checkpoint.
- Commit messages in pt-BR, following the repo's style (`guardian: …`).
- No stage touches anything outside its "Touches" column. If something else turns out to be needed, I stop and say so.
- Stages 1, 3 and 4 add no user-visible behavior to factory or teams runs. Stage 2 only adds a query string and a flag. So any stage can be paused without breaking the runs.
- Restarting the hubs (tmux `av`) is needed from stage 2 on. I'll say so at each checkpoint, and you restart them, since they're your terminals.

## Design

### 1. Tag connections by origin

- `AcpMember` gets an option `guard?: { origin: "software-factory" | "agents-teams"; label: string }`. When it is set, `#connect()` adds `?guard=<origin>&label=<label>` to `wsUrl`.
  - `demo/software-factory-acp/member-pool.ts` passes `{ origin: "software-factory", label: agent.name }`, plus the run id if the pool has it.
  - `demo/teams-acp/agent.ts` passes `{ origin: "agents-teams", label: member.id }`.
- A new hub flag, `--guard <origin>`, guards every connection on that hub. It is parsed in `demo/hub/args.ts`.
  - It is added to the 3008 and 3009 commands in `demo/lib/agents.ts` (and in the 3009 entry the docs list). That way the supervisor's and the factory's own children are covered too: `quality.ts` commands, git, and the kanban worker's runs through 3009.
- `demo/hub/server.ts` reads the query from the `connection` event's `request.url` and passes `guard` into `hub.connect(...)`.
- `demo/hub/hub-core.ts` records, for each ephemeral and each persistent client:
  - `guard`, the child `pid`, `startedAt`;
  - the last `sessionId` seen in a client→agent `session/prompt` (the hub already sees every message).
- `status()` exposes `guarded: [{connection, origin, label, pid, sessionId, turnActive}]`.

### 2. Guardian core: new `demo/hub/guardian/`

- **`proc.ts`** reads `/proc` once per scan: pid, ppid, comm, cmdline, starttime, utime+stime from `/proc/<pid>/stat`, plus `/proc/uptime`.
  - Memory (VmRSS + VmSwap from `/proc/<pid>/status`) is read **only for candidates**: guarded descendants older than the minimum age.
  - It is injectable (`readSnapshot: () => Snapshot`) so tests can use fake snapshots.
- **`classify.ts`** is pure functions:
  - `descendants(rootPid, snapshot)`.
  - CPU % as a **rate between two scans** (delta ticks / CLK_TCK / elapsed).
  - Flag reasons:
    - `stuck`: age ≥ minAge, mem ≥ limit and CPU < ~5%.
    - `hog`: mem ≥ 2× limit, even when busy.
    - `orphan`: an adopted process that is alive but no longer under any guarded root.
    - `group`: all guarded processes together exceed ½ of `os.totalmem()`. Every guarded process is reported, none is auto-killed.
- **`guardian.ts`**, `class ProcessGuardian`:
  - Scans every **60 s**, and only while the hub has guarded connections.
  - Keeps an **adoption registry** keyed by `pid:starttime`, so a reused pid is never confused with the old process. Every guarded descendant seen in a scan is adopted and attributed to `{origin, label, connection}`.
  - **Protected**, never flagged or killed:
    - the root agent process;
    - processes whose cmdline matches the hub's agent command tokens (`claude-agent-acp`, `codex-acp`, `opencode`, `agy`, `demo/*-acp/index.ts`);
    - the Claude SDK / codex CLI processes;
    - MCP servers;
    - anything matched by the `GUARDIAN_PROTECT` env regex.
  - **Settings**, held in memory and pushed by the backend:
    - `enabled` (on);
    - `memoryLimitBytes` (2 GB);
    - `minAgeMs` (5 min);
    - `autoKill` (off). Auto-kill acts only on `stuck` and `orphan`, never on a busy process and never on `group` alone.
  - **`kill(pid, startTime)`**:
    - First checks that the pid and start time still match an adopted, unprotected process.
    - Then sends SIGTERM to the process and its descendants, deepest first, and SIGKILL after `KILL_GRACE_MS` (reused from `demo/hub/spawn.ts`).
    - The tool call fails and the agent keeps going.
  - **`interrupt(connection)`** writes a `session/cancel` notification for the connection's last sessionId to the child's stdin, through its `ChildLink.send`. The turn ends and the agent stays alive.
  - It keeps a small in-memory event log (flagged, killed, auto-killed) for the UI.

### 3. Hub HTTP endpoints (`demo/hub/server.ts`, beside `/status`)

- `GET /guardian` returns `{supported, settings, scannedAt, guarded[], processes[], flagged[], events[]}`.
- `POST /guardian/kill {pid, startTime}`.
- `POST /guardian/interrupt {connection}`.
- `POST /guardian/scan` scans now.
- `PUT /guardian/settings`.

### 4. Backend aggregation (`backend/`)

- `backend/src/routes/guardian.ts`, mounted in `app.ts`, with zod contracts in `backend/src/guardian/contract.ts`:
  - `GET /api/guardian` fans out to the hubs in `GUARDIAN_HUB_PORTS`, a new setting in `config.ts` (default `3003,3005,3006,3007,3008,3009`). It merges their answers, tagging each with its hub and agent name; an unreachable hub is shown as offline.
  - `POST /api/guardian/kill | interrupt | scan` are proxied to the right hub port.
- Settings are persisted in migration `backend/migrations/020_guardian_settings.sql` (one row).
  - `PUT /api/guardian/settings` saves the row and pushes it to every hub.
  - On each `GET`, any hub whose settings differ is re-pushed, which heals a hub that restarted.

### 5. UI (`demo/`)

- Add `"guardian"` to `DemoView` in `demo/lib/views.ts`. In `demo/acp-demo.tsx` it goes through the `otherView` state, like observability: a branch in `setActiveView` and one in the render chain.
- In `demo/components/app-sidebar.tsx`, add a "Process Guardian" item (`ShieldAlert` icon) with a red `SidebarMenuBadge` that counts flagged processes.
- `demo/lib/guardian/api.ts` is a fetch client for `/api/guardian`. `demo/hooks/use-guardian.ts` polls every 10 s and shows a single sonner toast for each newly flagged process.
- `demo/components/guardian/`:
  - `guardian-view.tsx`: processes grouped by origin, then by label (factory role / teams member). Each row shows the command, pid, hub, memory, CPU %, age and reason badges. Actions: **Kill process tree** (AlertDialog confirmation), **Interrupt agent** (when a turn is active) and **Scan now**.
  - `guardian-settings.tsx`: the enabled and auto-kill switches, and inputs for the memory limit (GB) and minimum age (min).
  - Built from existing shadcn pieces: card, badge, button, alert-dialog, switch, input, empty, tooltip.

### 6. Docs

- New `docs/02-harness/guardian.md` (pt-BR, like the other docs).
- Update `docs/00-visao-geral/processos-e-portas.md`: the `--guard` flag on 3008 and 3009, and the `/guardian` endpoint.
- Save this plan as `demo/PROCESS-GUARDIAN-PLAN.md`, following the `demo/*-PLAN.md` convention.

## Verification

- **Unit tests** (`demo/hub/guardian/*.test.ts`, fake snapshots):
  - tree walking;
  - CPU rate across two scans;
  - each flag reason;
  - the group threshold;
  - orphan detection after the root goes away;
  - pid reuse (same pid, different starttime, is never killed);
  - protected processes are never flagged;
  - auto-kill skips busy processes and `group`.
- **Hub integration test** (extend `demo/hub/hub.integration.test.ts`):
  - a guarded connection to a fake agent (`demo/hub/testing/fake-agent.ts`) that spawns `sleep 300`;
  - with `minAgeMs=0` and `memoryLimit=0`, `GET /guardian` flags it;
  - `POST /guardian/kill` makes it disappear;
  - an unguarded connection's child never appears;
  - `interrupt` writes `session/cancel` to the agent's stdin.
- **Args tests:** `--guard` in `demo/hub/args.ts` tests. **AcpMember tests:** the URL gets `?guard=…`.
- **Backend route test** (`backend/src/routes/guardian.test.ts`, stubbed hub fetch): aggregation, an offline hub, proxying a kill, settings persisted and pushed.
- Run `pnpm test`, `pnpm --filter use-acp-backend test`, `pnpm typecheck` and `pnpm lint:ci`.
- **End to end:**
  1. Restart the hubs (tmux `av`) with the new commands, plus the backend and `pnpm dev`.
  2. Start a teams or factory run, and have a member run something that hangs and holds memory, e.g. `node -e "const a=[];setInterval(()=>a.push(Buffer.alloc(5e7)),100)"` stopped at ~1 GB, using a lowered limit and min age.
  3. Within about a minute the sidebar badge turns red and the row names the member.
  4. Kill it: the member's tool call errors and the run continues.
  5. Check that a plain chat session's child is never listed.
