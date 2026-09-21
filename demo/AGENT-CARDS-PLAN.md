# Agent cards with a per-agent config modal

## Execution settings

**Run this plan on Sonnet 5 (`claude-sonnet-5`) at medium effort.** It was planned on Opus 5. Do the stages in order; each ends with a validation and a commit, and the next stage starts only after the validation passes.

## Context

The sidebar's Agent group is one dropdown followed by a stack of controls that belong to whichever agent is selected: the workspace folder field, the WebSocket URL, the model and effort controls, and a "Background connections" list. Whose settings those are is not obvious, and switching agents rewrites the whole block. The goal is a compact **card per agent**, with a **config button** that opens a **modal with that agent's details**: connection, workspace folder, model and effort.

## Feasibility (checked in the code)

**Yes, it can be separated per agent, and it is a demo-only change** (`src/`, the backend and the bridges stay as they are). Two facts shape the design:

- **Workspace folder is fully per agent already.** `cwdByAgent` (from the previous work) is a map by agent id, and `WorkspaceFolder` is self-contained, so it moves into the modal unchanged and can be edited for any agent.
- **Model and effort exist only inside a session.** An agent reports them in the `session/new` reply, and they are stored per session (`sessionConfigOptions[sessionId]`). The hook exposes only the *active* session's (`use-acp-client.ts:709`), and `setSessionConfigOption` is called on `acp`, the selected agent's connection. The store's `Connection` has no agent handle (`src/state/atoms.ts`), so another agent's live session cannot be changed from the page without changing the hook.
  - **How this plan gets per-agent model and effort anyway:** the demo saves, per agent, (a) the last model and effort choices it has seen (as options) and (b) the values the user picked. The modal edits those saved values for **any** agent, and they are **applied automatically right after that agent's next new session**. For the selected agent with an open session, a change also applies to the live session immediately.
  - **Disabled, as you asked:** an agent whose options have never been seen (no session has ever been opened with it) shows the model and effort controls disabled, with the hint "Start a session with this agent once to choose its model and effort."

Reusable as they are: `ModelSettings`, `WorkspaceFolder`, `Dialog` (`ui/dialog.tsx`), `Card`, `Badge`, `AgentStatusDot` (in `app-sidebar.tsx`), `displayFolder` and `folderFor` (`lib/workspace-folder.ts`), `restrictModelOptions` (`lib/model-allowlist.ts`), `splitModelEffort` and `resolveModelEffortChange` (`lib/model-effort.ts`), and the pattern of the once-per-session correction effect in `acp-demo.tsx:521`.

## Target layout (top to bottom)

1. Header and Chat / Observability nav, unchanged.
2. **Agents:** one compact card per agent, replacing the Select, the inline folder field, the WebSocket line, the inline model settings and the Background connections list.
3. Agents Teams (`TeamSelector`), unchanged.
4. Connection (status, Connect/Disconnect), unchanged.
5. Sessions, unchanged.

**Card:** status dot (existing `AgentStatusDot`: waiting, running, live, off), the agent name, a second line with the agent's workspace folder (`displayFolder`, truncated) and its model when known. Clicking the card selects the agent, and the selected card is highlighted. A gear button (`aria-label="Configure <name>"`) opens the modal without selecting. A live agent that is not selected keeps its **Disconnect** action on the card, which replaces "Background connections".

**Modal** (one agent, titled with its name), three sections:
- **Connection:** the WebSocket URL and the launch command. Editable for Custom only (`customWsUrl`).
- **Workspace folder:** `WorkspaceFolder`, bound to that agent's folder.
- **Model and effort:** the agent's saved choices, editable; live when it is the selected agent with an open session.

## Stage 0: Save this plan

Copy this file to `demo/AGENT-CARDS-PLAN.md` and commit it, so the plan lives in the repository next to `KEEP-ALIVE-PLAN.md` and `WORKSPACE-FOLDER-PLAN.md`. As stages complete, the "Not verified" and "Problems" notes go into that file (Stage 5).

**Commit:** `docs(demo): plan for agent cards and a per-agent config modal`

## Stage 1: Pure logic for saved model and effort

**Files:** new `demo/lib/agent-config.ts` and `demo/lib/agent-config.test.ts`. No UI yet.
- Types: `SavedConfig = Record<string, string | boolean>` (configId to value) and the maps by agent id.
- Storage, never throwing, same style as `workspace-folder.ts`, under `acp-demo:config-by-agent` (saved values) and `acp-demo:options-by-agent` (last seen options): `readSavedConfigs`, `storeSavedConfigs`, `readSeenOptions`, `storeSeenOptions`. Drop malformed entries on read.
- `withSavedValues(options, saved)`: the options with `currentValue` replaced by the saved value, only when that value is one the option offers (a select's value must be among its options; booleans must be booleans).
- `configChangesToApply(options, saved)`: the `{ configId, value }` pairs from `saved` that differ from the options' `currentValue` and are valid for them, so an unknown or removed model is skipped, never sent.
- `currentModelName(options)`: the display name of the model option's current value, or `null`. Use `isModelOption` for finding the option, and handle grouped and plain lists.

**Tests:** round trips; malformed storage; `withSavedValues` ignores an unavailable value; `configChangesToApply` returns nothing when saved equals current, skips unknown ids and values, and handles booleans; `currentModelName` for grouped, plain and missing.
**Validate:** run the checks (`pnpm test && pnpm lint:ci && pnpm typecheck && npx tsc --noEmit -p demo`).
**Commit:** `feat(demo): pure logic for saved model and effort per agent`

## Stage 2: Card list and modal shell

**Files:** new `demo/components/agent-card.tsx`, `demo/components/agent-config-dialog.tsx`; `demo/components/app-sidebar.tsx`; `demo/acp-demo.tsx`.
- Move `AgentStatusDot` into `agent-card.tsx` and export it.
- `AgentCard` props: agent, `selected`, status flags (`isLive`, `isWaiting`, `hasOpenTurn`), `folder`, an optional `modelLabel`, `onSelect`, `onConfigure`, `onDisconnect`. The card has `aria-label="Select <name>"`, a separate gear button, and the Disconnect button stops propagation so neither selects the agent.
- The sidebar builds the cards from `agents`, with the live/waiting/open-turn logic that the `SelectItem` and Background connections blocks use today, extracted once. Remove the Select, the Background connections block and the `<p>` showing `wsUrl`.
- `AgentConfigDialog` (open state `configAgentId | null` in the sidebar): this stage renders the title and the Connection section, including the Custom WebSocket input moved from the sidebar.
- `acp-demo.tsx` passes `folderByAgent` (each agent resolved with `folderFor(cwdByAgent, id, legacyFolder)`) to the sidebar.

**Validate:** run the checks. In the browser: no console errors; a card per agent; clicking selects and highlights; the gear opens the modal without selecting; Disconnect on a live non-selected card works; Custom's URL is editable in its modal.
**Commit:** `feat(demo): a compact card per agent with a config modal`

## Stage 3: Workspace folder in the modal

**Files:** `agent-config-dialog.tsx`, `app-sidebar.tsx`, `acp-demo.tsx`.
- Add the folder section: `WorkspaceFolder` with `value` = that agent's folder, `onApply` = `setCwdFor(agentId, path)` with the **modal's agent id**, not the selected one, and `label` = "Workspace Folder". Editable for every agent, since it needs no live connection.
- Remove the inline `WorkspaceFolder` from the sidebar. `onCwdCheckingChange` stays, so New session is held while a check runs.
- **Preservation still holds:** the modal reads the map, and only the field's `onApply` writes it. Closing the modal with a half-typed path applies nothing, and closing it mid-check leaves New session enabled (the existing unmount cleanup does this).

**Validate:** run the checks. In the browser, set one agent's folder from its modal without selecting it: only that card's folder line changes. Select it and start a session: the header names that folder. Reload: all folders survive.
**Commit:** `feat(demo): the workspace folder is set from the agent's config modal`

## Stage 4: Model and effort in the modal

**Files:** `agent-config-dialog.tsx`, `model-settings.tsx`, `app-sidebar.tsx`, `acp-demo.tsx`.
- **State (`acp-demo.tsx`):** `savedConfigByAgent` and `seenOptionsByAgent`, loaded and saved with the Stage 1 helpers.
  - When the selected agent's `sessionConfigOptions` change, record them in `seenOptionsByAgent[agentId]`, after `restrictModelOptions`.
  - `handleModelSettingChange` (the live path) also saves the resolved `{ configId, value }` into `savedConfigByAgent[agentId]`, so the next session starts with it.
  - `setSavedConfigFor(agentId, configId, value)` is the only other writer, used by the modal for agents without a live session.
- **Apply on a new session:** an effect like the allowed-model correction (`acp-demo.tsx:521`): for a session **created by New session** (track those ids in a ref) and once per session, run `configChangesToApply(currentOptions, savedConfigByAgent[agentId])` and send each change with `executeSetConfigOption`. **Resumed sessions are never touched:** they keep their own model. Skip while `blockedModel` (the allowlist correction) is pending, so the two never fight.
- **Modal section:** for the selected agent with an open session, `ModelSettings` with the live options. For any other case, `ModelSettings` with `withSavedValues(seenOptions, saved)`, whose changes call `setSavedConfigFor`. For agents that encode effort in the model id (`effortInModelId`), pass both paths through `splitModelEffort` and `resolveModelEffortChange`, as the sidebar does today.
- **No options ever seen:** `ModelSettingsPlaceholder` in `model-settings.tsx`: the same controls, disabled, with the hint "Start a session with this agent once to choose its model and effort."
- **Card model line:** `currentModelName` of the live options (selected agent) or of `withSavedValues(seenOptions, saved)`; nothing when unknown.
- Remove the inline `ModelSettings` from the sidebar.

**Validate:** run the checks. In the browser: an agent never used shows the disabled placeholder; after one session its options appear. From another agent's modal, pick a model, then select that agent and start a new session, and it opens with the picked model (the card and the modal agree). Resuming an old session keeps that session's own model. Changing the model in a live session updates the card, and the next new session starts with it.
**Commit:** `feat(demo): model and effort are set per agent from its config modal`

## Stage 5: Polish, end-to-end and docs

- Narrow sidebar: name and folder truncate, and the gear and Disconnect never wrap.
- Keyboard: Tab reaches the card and then the gear; Enter or Space activates each; Esc closes the modal.
- Earlier test scripts drive `#agentSelect`, which no longer exists. Use `[aria-label="Select <name>"]` and `[aria-label="Configure <name>"]`.
- Re-run the preservation checks from the previous work against the cards (switch agents, start sessions, reload, resume): every agent's folder is unchanged by anything except its own field.
- Update `demo/AGENT-CARDS-PLAN.md` with what was built, the problems met, and what was verified and what was not.

**Commit:** `docs(demo): record the agent cards and config modal`

## Files

- New: `demo/AGENT-CARDS-PLAN.md`, `demo/components/agent-card.tsx`, `demo/components/agent-config-dialog.tsx`, `demo/lib/agent-config.ts` and its test.
- Changed: `demo/components/app-sidebar.tsx` (main), `demo/components/model-settings.tsx`, `demo/acp-demo.tsx`.
- Unchanged: `src/`, the backend, the bridges.

## Risks to watch

- The apply-on-new-session effect must run once per created session, and never on a resumed or restored one.
- A saved model that a later session no longer offers is skipped by `configChangesToApply`, not sent.
- Agents that report no options (`This agent doesn't offer model settings.`) keep that message in the modal.

---

# Outcome

Built in five local commits on `feat/stay-alive-sessions-persistence` (none pushed), executed on Sonnet 5 at medium effort.

## What was built

- `demo/lib/agent-config.ts`: the pure logic (`withSavedValues`, `configChangesToApply`, `currentModelName`) and storage that never throws, with tests.
- `AgentCard` and `AgentConfigDialog` replace the dropdown, the Background connections list and the inline folder, WebSocket and model controls. A gear opens the modal without selecting the agent, and a live agent that is not selected shows Disconnect on its card.
- The modal has three sections: connection (URL editable for Custom, launch command), workspace folder (any agent), and model and effort.
- Model and effort: for the selected agent with an open session the modal edits that session; for any other case it edits what the agent last offered with the user's picks in place, and those picks are applied right after the agent's next **new** session. A resumed session keeps its own model. An agent that has never opened a session shows the controls disabled with a hint.

## Problems and solutions

1. **The sidebar's status dots were always grey, and had been before this work.** It imported `useAcpStore` from the built `use-acp` package, while the hook writes to the copy under `src/`, so it read a second, empty store. That also made the old Background connections list and the sessions' running spinners dead. Fixed by importing the store from `../../src/state/atoms.js`, as the dashboard already does. Found while checking that Disconnect showed on a live card.
2. **The first time an agent opened a session, its options were never recorded.** The effect guarded on a ref to the session list and could run a moment before the new session was in the list, with nothing to re-trigger it. Fixed by making the session's owning agent a dependency (state, not a ref), for both the recording and the apply effect. The live check caught it as the placeholder still showing for an agent that had just been used.
3. **Focus was lost when the modal closed.** With no trigger element Radix has nowhere to return it. It now goes back to that agent's gear.
4. **A separator overflowed the sidebar by 8px**, giving it a horizontal scrollbar. The sessions separator now has `mx-0`.
5. **Test-script traps:** clicking by coordinates misses a row that has scrolled out of view (use the element's own click); a session with no messages cannot be reloaded by Claude Code (send one message first); an id prefix shared by two sessions clicked the wrong row.

## Verified live (headless Chrome, Claude Code and OpenCode running)

- A card per agent; clicking selects and highlights; the gear opens that agent's modal without changing the selection; Esc closes it; Custom's URL is editable in its modal; Disconnect shows on a live, non-selected card.
- A folder set from a non-selected agent's modal changes only that agent's card, is used by its next session's header, survives a reload, and a half-typed path applies nothing when the modal closes.
- An agent never used shows the disabled placeholder and hint; after a session its options appear.
- Changing the model live updates the card and is saved for the agent. Picking a model from the modal of a non-selected agent is saved, and that agent's next **new** session starts with it. Resuming an earlier session keeps the model it had.
- Keyboard: Tab reaches the card and then its gear, Enter opens the modal, Esc closes it with focus back on the gear, Space selects a card.
- The folder-preservation checks from the previous work, against the cards: switching away and back, disconnecting and reconnecting, and resuming a session leave every agent's folder unchanged, and the resumed session's header names its own folder.

## Not verified

- **The effort slider and fast mode:** the two agents that were running (Claude Code, OpenCode) show only a model select here. The effort-in-model-id path (agy) goes through `splitModelEffort` and `resolveModelEffortChange` as the sidebar did, but agy was not started.
- **Gemini, Codex, agy, Custom** were only opened as cards and modals, not connected.
- **The saved choice for a boolean (fast mode)** is covered by unit tests only.
- **A very narrow sidebar:** overflow was checked at the default width; truncation is by CSS.
- The Observability dashboard's resume was not clicked; it uses the same `handleResumeSession` as the sidebar.
- An earlier run of the resume check timed out once (the new-session step, then a stuck "Reopening…" on an empty session) and passed on a rerun; the cause of the one-off was not found.

## Agents Teams (follow-up)

**Problem:** Agents Teams lost its workspace folder selector. The sidebar was given `singleAgents(AGENT_CONFIGS)`, which removes the team agent because teams are picked in their own group. Before the cards, the folder field followed whichever agent was selected, the team agent included. Once it moved into a per-agent modal, the team agent had no card and so no gear to open one. Its folder data already worked (`folderByAgent` covers every agent, and the teams bridge honours the session's `cwd`); only the way in was missing.

**Fix:** the sidebar now gets every agent and splits them itself (`singleAgents`, `isTeamAgent`). The team agent has a card at the top of the Agents Teams group, above the Team select, using the same `renderCard` as the other agents. Its gear opens the same modal, and the existing lookup finds the team agent without changes. Two optional `AgentConfig` fields keep the dialog generic:
- `modelSettingsNote` replaces the model and effort controls for the team agent. It reports only which team runs, so the placeholder "Start a session… to choose its model" could never come true. The note says where the team's models are set instead.
- `workspaceNote` explains that the picked folder is where the team and its members work, while its notes and session history stay in the launch folder (`--workspace`, `#stateRoot`). Otherwise the flag in the launch command looks as if it overrides the picker.

The Team select's hint, "switch from the agent above", now reads "Picking a team switches to Agents Teams", since the card right above it is the team agent itself.

**Verified live** (headless Chrome, with Agents Teams, Claude Code and OpenCode running):
- **Placement:** the team card is in the Agents Teams group above the Team select, and the Agent group still has only the 6 single agents.
- **Modal:** it shows both notes and no model controls, placeholder or "Applies to" line.
- **Folder:** setting the team's folder from the modal, without selecting the team, changed only `teams` in `acp-demo:cwd-by-agent` and only the team card. The selection stayed on Claude Code, and the folder survived a reload.
- **Keyboard:** Tab goes from the last single agent's gear to the team card, then to its gear.
- **Team select:** picking a team switched to the team agent and highlighted its card.
- **Sessions:** a new team session's header named the picked folder, and the picked team ("Pair") was applied to it. Moving the team to `/tmp` hid that session from the list, and moving back showed it again. The other agents' folders were unchanged throughout.

**Not verified:** a full team turn working in the picked folder. Only session creation and the team switch were driven.
