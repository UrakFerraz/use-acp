# Working in a real folder: review, fix and finish the workspace-folder feature

## Execution settings

Planned on Opus 5, executed on Sonnet 5 at medium effort, as the plan required.

## Context

Another agent added a "Workspace Folder" field so ACP agents can work in a project folder instead of
the hardcoded `/tmp`. Its summary said the feature was implemented. It was uncommitted, unreviewed
and, when opened in a browser, **the whole page was blank**.

This document records what was wrong, what was built to fix it, the problems hit while building it,
and what was verified, including what was not.

---

## What was wrong with the original change

Found by reading the diff, the SDK types, and the agents' own code, then confirmed in a browser.

| # | Problem | Evidence |
|---|---|---|
| 1 | **The page crashed.** `AppSidebar` declared `cwd` and `onCwdChange` in its prop *type* but never destructured them | Headless Chrome: `#acp-demo` empty, `ReferenceError: cwd is not defined at AppSidebar`. `tsc -p demo` and `pnpm lint:ci` both failed |
| 2 | **agy and Agents Teams ignored the folder.** Both resolved the working directory with `#workspaceFor`, which preferred the `--workspace` launch flag over the session's `cwd`, and both are launched with `--workspace $PWD` | `demo/agy-acp/index.ts`, `demo/teams-acp/index.ts` |
| 3 | **Resuming used the wrong folder.** `Session` had no `cwd`, so `loadSession` sent whatever folder was selected *now*. The ACP spec says a loaded session's `cwd` must match the one it was created with | SDK `LoadSessionRequest` docs |
| 4 | **Changing folder did not refresh the session list.** `listSessions` ran once per agent connection | `seenAgentsRef` guard in `acp-demo.tsx` |
| 5 | **No validation.** The field applied on every keystroke and accepted relative paths, `~`, typos and missing folders. Claude Code rejects those (`cwd must be an absolute path`, `does not exist`) | `validateCwd` in `claude-agent-acp` |
| 6 | **`.teams/` would land inside the user's project** once (2) was fixed, because Agents Teams stored its session files under its working folder | `demo/teams-acp/session-store.ts` |
| 7 | `sessionParams.cwd` passed to `useAcpClient` did nothing: the hook never reads `sessionParams` | grep |
| 8 | The `walkthrough.md` the summary mentions is not in the repository | `find` |

**Why #1 slipped through:** Vite does not typecheck, so "run `pnpm dev`" looked fine to whoever
wrote it only if they never loaded the page. The same gap already caused four bugs in the earlier
keep-alive work (see `KEEP-ALIVE-PLAN.md`, "What was built"). `tsc -p demo` is not part of `pnpm
typecheck`, because the root `tsconfig.json` only includes `src/`.

## Decisions made with the user

- **Folder input:** a validated path field **plus** a Browse dialog and recent folders (chosen over a
  validated field alone).
- **Order:** the crash fix first and on its own, so the page works even if the rest takes a while.

---

## What was built

Eight commits on `feat/stay-alive-sessions-persistence`, in this order.

### 0. The crash fix (`7406b4f`)

Destructure `cwd` and `onCwdChange` in `AppSidebar`. Committed together with the original field, since
it was the only working state of that feature. Verified by loading the page in Chrome: `#acp-demo` has
children and there are no console errors.

### 1. Backend: resolve and browse folders (`c7d6471`)

The browser cannot see the filesystem, but the backend runs on the same machine as the agents.

- `GET /api/fs/resolve?path=` expands `~`, normalises `.`/`..` and trailing slashes, follows symlinks
  to the canonical path, and reports `exists`, `isDirectory` and `readable`. A relative path is a 400.
- `GET /api/fs/list?path=` returns subfolders only, sorted, dotfolders hidden unless `?hidden=1`,
  symlinks-to-folders included, dangling links and files excluded, capped at 500 with a `truncated`
  flag. Missing is a 404, a file a 400, unreadable a 403.
- Pure logic in `backend/src/fs/folders.ts` takes `home` as a parameter, so it is tested against a
  temp tree; the router is a thin layer over it.
- The backend is bound to loopback and answers only with folder names, never file names or contents.

### 2. Bridges honour the session's folder (`bb86ffe`)

- New `demo/lib/workspace-path.ts`: a client `cwd` must be absolute and an existing directory,
  otherwise the bridge answers **-32602** with the reason. `--workspace` is now only the default for a
  client that sends no `cwd`.
- **Agents Teams split "where the team works" from "where its state lives".** Notes and the event log
  stay under the launch workspace's `.teams/`; each `session.json` records the folder the session
  works in (`record.workspace`); `session/list` returns only that folder's sessions. Members and a GEO
  report use the picked folder. Resume uses the folder recorded with the session, falling back to the
  request's `cwd` only if that folder has since gone.
- **No migration:** a record from before the split stored the launch workspace as its workspace, which
  is where it worked, so it lists under that folder unchanged.

### 3. A typed client and the picker's logic (`638ad61`, `c7ab6e1`)

- `createFsClient` shares its response types with the backend through the import-free
  `backend/src/contract.ts`, so the two cannot drift. A network failure rejects with the fetch's own
  `TypeError`; any other failure with an `FsApiError` carrying the backend's message. That difference
  is what lets the UI tell "the backend is not there" from "the backend said no".
- `demo/lib/workspace-folder.ts`: `/a/b` and `/a/b/` compare equal; display shows `~` and shortens
  from the left so the distinguishing end survives; the recent list dedupes, moves reuse to the
  front and caps at five; each reason a folder is unusable has plain wording; storage never throws.

### 4. The picker (`33255a6`)

- Applies on **Enter or blur**, only after the backend confirms the folder, showing the canonical
  path or the reason it was refused. Esc reverts. The folder is stored only once valid.
- **Browse** dialog: breadcrumb, up, home, subfolders, hidden-folders switch, "Use this folder".
- **Recent** chips.
- **Backend down:** an absolute path is still accepted, with a note that it was not checked, because
  the agent validates it itself. `~` cannot be expanded without the home directory, so it is refused.
- The dead `sessionParams` was removed.

### 5. Hold off new sessions while a folder is checked (`6946c9c`)

See "Problems and solutions", #6.

### 6. Sessions belong to a folder (`37e95d9`)

- `Session.cwd`: the folder at creation, or what the agent reports for a restored session.
- Resume sends **the session's** folder, not the selected one.
- The sidebar lists only the selected folder's sessions, so **Clear all** means this folder's.
- The session listing moved out of the once-per-connection initialize effect into its own effect that
  runs per connection **and** per folder.
- The chat header shows the active session's folder.

---

## Problems and solutions

### 1. Vite hides type errors, so the crash shipped

**Problem:** the page compiled and served with a `ReferenceError` waiting at render time.
**Solution:** fix the destructuring, then treat "render the page in a real browser" as a check after
every step that touches the demo, not just green types. A small CDP script loads the page and reports
whether `#acp-demo` has children and any uncaught errors.

### 2. The bridges could not be pointed anywhere

**Problem:** `#workspaceFor` preferred `--workspace`, so a chosen folder never took effect.
**Solution:** follow the ACP spec: `cwd` is the session's working directory. **A bad `cwd` is an
error, not a silent fallback**, since falling back would hide exactly the mistake the user needs to
see.

### 3. In Agents Teams one path meant two things

**Problem:** `workspace` was both where members work and where `.teams/<id>` lives. Pointing it at a
project would have scattered session state through the user's repository.
**Solution:** a separate `#stateRoot` (the launch workspace), with each record remembering the folder
it worked in. Old records stay valid because their recorded workspace already equals the launch
workspace.

### 4. The bridges cannot import from `src/`

**Problem:** the bridges run under Node's type stripping, which cannot resolve a `.js` import of a
`.ts` file. The earlier observability work already hit this as an `ERR_MODULE_NOT_FOUND` at startup.
**Solution:** the shared helper lives in `demo/lib/workspace-path.ts` with no `src/` imports.
Verified by booting both bridges with plain `node` and doing the `initialize` handshake.

### 5. Attributing sessions to the wrong agent while switching

**Problem:** the new listing effect could read the selected agent while the connection object was
still the previous agent's, labelling one agent's sessions with another's id. The old code avoided
this by capturing the agent at the moment a connection was first seen.
**Solution:** record which agent each connection belongs to, when it is first seen, in a `WeakMap`,
and have the listing effect read that instead of what is currently selected.

### 6. A session could silently start in the wrong folder (found by testing)

**Problem:** driving the real UI, the header said the session was in `/tmp` although the field showed
the new path. The field's text changes on every keystroke but the folder applies only after the
backend confirms it, and my script clicked New session inside that window. A real user can do the
same by typing a path and clicking straight away.
**Solution:** the picker reports when it is checking, and the New session button is held (showing its
spinner) until the folder has applied. The test script was also wrong: it waited on the input's text,
not on the applied folder. Waiting for the stored value is what a patient user sees.

### 7. The backend process was stale

**Problem:** twice the dashboard or picker looked broken because the running backend predated the
routes it needed (it is started with `start`, not the watching `dev`), so the new routes returned 404.
It was indistinguishable from "backend down": the UI correctly fell back to its offline mode, which
is why it looked like a real outage.
**Solution:** restart the backend after adding routes. Worth knowing when a UI shows "offline" while
the backend is plainly listening.

### 8. Two quality slips in my own tests

**Problem:** a pointless ternary in an expected list and an unused-import workaround in the folder
tests. Both passed, which is why they were easy to leave.
**Solution:** removed before committing.

---

## Validation

### Automated

- `pnpm lint:ci`, `pnpm typecheck`, `npx tsc --noEmit -p demo` and the backend typecheck: clean.
- **422 root tests pass** (2 skipped), **96 backend tests pass**.
- New coverage: the folder routes against a temp tree (`~`, `..`, symlinks, a file, a dangling link,
  hidden folders, the 500 cap, an unreadable folder, relative paths); the bridge helper; the per-folder
  session store including old records; the fs client; the picker's pure logic.

### Live, in headless Chrome against the running services

- The page renders after the crash fix, with no console errors.
- `~/dev/use-acp/` applied as `/home/urak/dev/use-acp`; a missing path and a relative path were refused
  with a reason and **not stored**; Esc reverted; Browse to a subfolder and "Use this folder" applied
  it; a recent chip re-applied the previous folder; the folder survived a reload.
- **Claude Code**, session started in `demo/`: asked for its working directory, it answered
  `/home/urak/dev/use-acp/demo`. The chat header named that folder. Switching to `src/` emptied the
  session list; switching back showed the session again.

### Live, over stdio against the bridges

- **agy**, launched with `--workspace` pointing at the repo (the setting that used to override the
  client): a relative `cwd` was refused with -32602, and with a real folder it answered with that
  folder.
- **Agents Teams**: relative and missing folders returned -32602 with clear messages; a real folder
  created a session; **no `.teams/` appeared in the picked folder**; the record was stored under the
  launch workspace with `workspace` set to the picked folder.

### Not verified

- A full team turn working in a picked folder (only session creation was driven for Teams).
- Resuming a session after a page reload, and the resume path sending a session's own folder rather
  than the selected one (implemented and reasoned, not exercised end to end).
- The picker with the backend actually stopped (covered by unit tests of the fallback logic).
- OpenCode, Gemini and Codex: they were not driven. Claude Code's session list and `validateCwd` were
  read in source; the others' handling of `cwd` was not checked.

## Security note

`/api/fs/*` lets the demo browse folder names on the machine. It is safe for a local demo because the
backend binds to `127.0.0.1` and returns only folder names, but it should not be exposed beyond
loopback without authentication.

---

## A folder per agent

Changing the folder for one agent used to change it for all of them, because the page kept a single
`cwd`. Each agent now keeps its own. Planned on Opus 5, executed on Sonnet 5 at medium effort, in
three commits.

### What changed

- **Storage.** The selected folder is a map by agent id under `acp-demo:cwd-by-agent`
  (`readStoredFolders`, `storeFolders`, `folderFor` in `demo/lib/workspace-folder.ts`). An agent with
  no entry falls back to the single folder saved under the old `acp-demo:cwd` key, so nothing is lost
  on upgrade. Recent folders stay shared: a folder picked for one agent is a one-click chip for the others.
- **Only the folder field writes the map.** Switching agents, reconnecting, reloading and resuming
  only read it. `setCwdFor` is called from one place, the sidebar's `onCwdChange`, bound to the
  selected agent at render time.
- **Resume.** `resumeFolder` decides which folder a resume sends: the session's own, else the folder
  picked for the agent that owns the session, never whichever agent is selected now.
- **Session listing** uses the folder of the agent the connection belongs to, not the selected one,
  for the same reason as problem #5 above: the connection lags the selection during a switch.
- **The field is remounted per agent** and labelled with the agent's name. On unmount it drops a
  check still in flight and reports `checking = false`, so New session is not left held.

### Verified live (headless Chrome, Claude Code and OpenCode running)

- Claude Code at `demo/` and OpenCode at `src/`: switching back and forth shows each agent's own
  folder, and both survive a reload. A new agent starts at the legacy folder, not another agent's.
- Visiting OpenCode, and resuming a Claude session from the sidebar, left both stored folders unchanged.
- After a reload, a stored Claude session is listed, resumes with the header naming `demo/`, and the
  agent answers that its working directory is `/home/urak/dev/use-acp/demo`.
- With only the old `acp-demo:cwd` key, both agents show that folder.
- A half-typed path does not follow to the next agent, the label names the agent, and New session is
  not held after switching.

### Not verified

- Resuming from the Observability dashboard: it calls the same `handleResumeSession`, but was not clicked.
- The unmount cleanup with a check genuinely in flight: the backend answered before the switch, so the
  path was applied to the agent it was typed for. The cleanup is reasoned, not exercised.
- OpenCode answering its working directory: its header showed `src/`, but the answer check matched the
  header text too, so it proves the header, not the agent.
- The keep-alive reconnect path, and Gemini, Codex, agy, Teams and Custom.
- After switching agents, "the last session is restored automatically" did not happen in the run
  (the header read "No active session"). Not checked whether it did before this change.
