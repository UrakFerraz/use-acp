# Per-agent model, effort and sub-agent option in the Newio Runtime tab — staged

## Context

Each Newio agent runs its own engine process (Claude Code, Codex, OpenCode, agy) and its own ACP sessions, keyed `(agent_id, route_key)`. No session is shared between agents. `isolated` is one session per conversation; the default `chat-shared` is also multi-session.

Today the model can only be changed per conversation from the control menu, effort cannot be set, neither has an agent-level home, and nothing controls whether a session may spawn sub-agents.

Goal:
1. Set **model and effort per agent** in the Runtime tab; every session of that agent uses them on its own engine.
2. A **per-agent sub-agent option**: the agent decides (default), off, or team — the agent's own sub-agent team on its engine's built-in mechanism, with optional team model and effort.

Possible: model + effort on Claude Code, Codex, OpenCode. agy: model only (effort is part of the model id). Gemini: neither through this path.

## Rules for this work

- **Change other aspects only if necessary.** Everything is additive. An agent with no model, no effort and sub-agents left on "agent decides" behaves exactly as today.
- **Every stage has its own tests and its own validation gate.** A stage starts only after the previous gate passes. A gate failure caused by something outside the stage is reported, not fixed.
- Each stage leaves the tree green and stands on its own.

**Not touched:** the published package (`src/`), `demo/newio-connector/daemon.ts`, `launchers.ts`, `scripted-agent.ts`, `demo/lib/newio/agent-types.ts`, the conversation control menu, Peek, the Observability pipeline, session modes and routing, the hub, Teams, Software Factory, the ACP SDK version, the `AgentControl` contract, and the existing meaning of `newio_sessions.model`.

## Design in brief

- **Wanted model** for a session = the conversation's pick ?? the agent's model. **Wanted effort** = the agent's effort. When nothing is wanted the connector sends nothing: today's behaviour.
- **Applied at the start of each turn** (after `#open`, before `prompt`) and at once on open idle sessions when the setting changes; never mid-turn by this feature. State-based: send only what differs; model first, then effort from the options the model change returned (all three engines rebuild the effort list per model).
- This reaches open, closed and stored-only sessions, needs no control event (those are lost when the connector is offline), and re-applies after `session/load`, where Claude Code and agy do not restore effort.
- **A conversation pick is stored in a new column** (`newio_sessions.pick_model`), written only by the existing `set_model` control. The existing `model` column keeps its meaning. Changing the agent's model clears that agent's picks.
- **Option lists** come from what the engine last reported (`config_options`: models, and effort levels per model). Free text before a first run.
- Reuse `modelChange`, `effortChange`, `matchConfigValue`, `findConfigOption` from `demo/teams-acp/session-config.ts` (loads under plain Node). Effort is found by category `thought_level`: `effort` on Claude Code and OpenCode, `reasoning_effort` on Codex. **Do not import `demo/lib/model-effort.ts` in the connector**: it fails under Node while lint, typecheck and tests pass.
- **Sub-agent option** uses each engine's own switch (table in stage 5). "Team" is the engine's built-in feature, not `demo/teams-acp`, which replaces the agent's engine and has no Newio tools, controls or approvals.

## Stage 0 — Baseline (no code change)

Run the full check list below and record the results, so later failures are attributable.
Known before starting: `pnpm exec tsc -p demo` has 1 error (`demo/hooks/observability-hooks.test.ts:128`); `backend/src/db/migrate.test.ts` lists stop at 007 although 008 exists.

**Gate:** results recorded.

## Stage 1 — Backend: store and serve the setting

No behaviour change for any agent.

- `backend/migrations/009_newio_agent_model.sql` (new): `newio_agent_runtimes.model`, `.effort`, `.config_options jsonb`; `newio_sessions.pick_model`. All nullable.
- `backend/src/db/migrate.test.ts`: append 008 and 009 to its three lists (required for the new migration to pass).
- `backend/src/newio/contract.ts`: optional `NewioRuntime.model`, `.effort`, `.config_options`; `NewioConfigOptions { models: NewioOption[]; efforts: Record<string, NewioOption[]> }`. Optional so existing fixtures stay valid.
- `backend/src/routes/newio/agents.ts`: `runtimeSchema` (new fields optional; omitted keeps the stored value), `toRuntime`, the `PUT /agents/:id/runtime` upsert; null `config_options` when `type` or `command` change; null that agent's `pick_model` when its model changes.
- `backend/src/routes/newio/daemon.ts`: `PATCH /agents/:id/runtime` accepts `config_options` (the route's existing `CASE WHEN $n::boolean` pattern); the session `PUT` accepts `pick_model`, written only when provided. `model` and `mode` handling unchanged.

**Tests** (`backend/src/routes/newio/newio.test.ts`, `agent-api.test.ts`):
- model/effort validated, saved, returned;
- a save that omits them keeps the stored values (an older client does not null them);
- changing the model clears picks for that agent only; changing effort does not;
- changing the program nulls `config_options`;
- `PATCH` stores `config_options` and leaves it when omitted;
- session `PUT` sets and clears `pick_model` only when provided; `model` behaves as before.

**Gate:** `pnpm lint:ci`; `pnpm --filter use-acp-backend typecheck`; backend tests with the database (command below); the current UI still saves a runtime.

## Stage 2 — Runtime tab: Model and Effort controls

Saved and reloaded; engines not yet affected.

- `demo/lib/newio/api.ts`: widen the `saveRuntime` Pick.
- `demo/components/newio/agents/runtime-tab.tsx`: `Draft`, `draftOf`, `save()`; Model and Effort as a `Select` over `agent.runtime.config_options` with a "Not set" entry, keeping a saved value missing from the list; a text `Input` when nothing is reported yet or the draft's program differs from the saved one; changing the program resets both; Effort disabled with a hint when the engine reports no effort levels.

**Tests** (new `demo/components/newio/agents/runtime-tab.test.tsx`, pattern from `demo/components/newio/peek/read-only.test.tsx`, asserting on the mocked `client.saveRuntime`): inputs when nothing reported; selects when options exist; unknown saved value kept; effort list follows the selected model; program change resets; "Not set" saves null; other fields saved as before.

**Gate:** `pnpm lint:ci`; `pnpm test`; `pnpm exec tsc -p demo` shows only the baseline error; in the app, save a model and effort, reload, values persist, agent behaviour unchanged.

## Stage 3 — Connector: apply to every session

- New `demo/newio-connector/choices.ts` (pure): wanted values, the changes to send, merging reported options. A wanted free-text value is resolved once per session, so an alias the engine reports under another id is not re-sent every turn.
- `demo/newio-connector/agent-runtime.ts`:
  - `Session.pick`; `#persisted` carries `pick_model`; `#session` seeds the pick.
  - `#applyChoices(session)`, serialised per session, called in `#turn` after `#open`; logs a value the engine does not offer.
  - `#restore` skips its model step when a wanted model exists; mode unchanged.
  - `control()` `set_model`: also records the pick and saves it. Nothing else in `control()` changes.
  - `agent` becomes a getter/setter so `daemon.ts` stays as is: on a changed model or effort, drop in-memory picks (model change only) and apply to open idle sessions.
  - `#syncChoices` reports changed option lists, only while the running process matches the saved program.
  - `liveState()`: `effort` and `pick` per session (`NewioLiveSession` gains them as optional fields).
- `demo/components/newio/agents/runtime-tab.tsx`: read-only list of the agent's live sessions (route key, model, effort, picked in conversation); replace "Changes apply on the agent's next start" with: model and effort reach each session at its next turn; other fields on the next start.

**Tests:**
- `demo/newio-connector/choices.test.ts`: precedence; nothing wanted sends nothing; model then effort; alias resolved once; effort absent for a model; options merged per model.
- `demo/newio-connector/agent-runtime.test.ts` (extend the fake agent with an effort option): setting applied on fresh open, on resume, after rotation and idle reopen; two `isolated` sessions get the same setting; two agents in one conversation keep separate sessions and models; pick beats setting; a model change drops picks; no set while `busy`; unset agent sends nothing and `#restore` behaves as today; options reported once per change.
- `runtime-tab.test.tsx`: session list renders live sessions.

**Gate:** `pnpm lint:ci`; `pnpm test`; `node -e "import('./demo/newio-connector/agent-runtime.ts').then(()=>console.log('ok'))"`; then live:
1. Scripted agent, `isolated`, two conversations: set a model, message each; both sessions show it in the tab's list and in Observability.
2. Change the model while one session is mid-turn: that turn keeps its model, the next uses the new one.
3. Pick another model from one conversation's menu: only that session changes; saving a new agent model resets it.
4. Restart the connector: sessions come back on the saved model.
5. Claude Code or Codex agent: set model and effort; both show per session and in Observability turns. agy: Effort disabled.
6. An agent left unset behaves as before.

## Stage 4 — Sub-agent option: storage and tab controls

Saved and shown; engines not yet affected.

- `backend/migrations/010_newio_agent_subagents.sql` (new): `subagents text NOT NULL DEFAULT 'agent'` (CHECK `agent|off|team`), `team_model`, `team_effort`.
- `backend/src/db/migrate.test.ts`: append 010.
- `backend/src/newio/contract.ts`, `backend/src/routes/newio/agents.ts`: the three optional fields, same keep-when-omitted rule.
- New `demo/lib/newio/subagents.ts`: per agent type, which of off / team / team model / team effort the engine supports and when it takes effect. Shared by the tab and the connector.
- `demo/lib/newio/api.ts`, `runtime-tab.tsx`: a Sub-agents select (Agent decides / Off / Team) with team model and effort, each enabled per engine, and the "when it applies" hint.

**Tests:** backend validation, default `agent`, omitted kept; tab enables controls per engine and saves them; `migrate.test.ts`.

**Gate:** `pnpm lint:ci`; backend typecheck and tests; `pnpm test`; save each value in the app and reload.

## Stage 5 — Connector: apply the sub-agent option

- New `demo/newio-connector/engines.ts` (pure): per agent type, the session `_meta` and the spawn-env additions. `agent` yields nothing, so existing agents are unchanged.
- `demo/newio-connector/agent-runtime.ts`: pass the `_meta` on `newSession` and `loadSession`; merge the env additions in `#spawn` after the inherit/replace choice, never into the stored `runtime.env` (one stored variable flips an empty env from inherit to replace and drops PATH/HOME). If the owner already set the same JSON variable, merge into it; if it is not valid JSON, leave it and log.

| Engine | `off` | `team` | Team model | Team effort | Takes effect |
|---|---|---|---|---|---|
| Claude Code | `disallowedTools: ["Agent"]` | env `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` | `CLAUDE_CODE_SUBAGENT_MODEL` + `_FORCE` (hard pin) | not available; inherits the session's | when a session opens (`_meta.claudeCode.options`) |
| Codex | `features.multi_agent` / `multi_agent_v2` = false | on by default | `agents.default_subagent_model` (a default, not a pin) | `agents.default_subagent_reasoning_effort` | next start (`CODEX_CONFIG`) |
| OpenCode | `permission.task: "deny"` | built-in `general` / `explore` | `agent.<name>.model` (hard pin) | `agent.<name>.variant` | next start (`OPENCODE_PERMISSION`, `OPENCODE_CONFIG_CONTENT`) |
| agy, Gemini, scripted, custom | not supported; controls disabled | | | | |

With no team model or effort, a team's sub-agents run on what their session does: forced on Claude Code (`CLAUDE_CODE_SUBAGENT_MODEL=inherit` with `_FORCE`), and by the program's own rule on Codex and OpenCode, where Codex's model can still name another when it spawns one. The connector keeps not advertising the ACP `subagents` capability (SDK 1.4.0 drops those updates).

**Tests:** `demo/newio-connector/engines.test.ts` (per engine and value; `agent` yields nothing; JSON env merge; invalid JSON left alone); `agent-runtime.test.ts` (`_meta` sent on new and on load; nothing sent for `agent`; env additions do not change the inherit/replace rule).

**Gate:** `pnpm lint:ci`; `pnpm test`; the Node import probe; then live, per engine:
- `off`: ask for a sub-agent; none is spawned.
- `team` with a team model: the spawned sub-agent runs on it.
- An agent left on `agent` behaves as before.

These were read from engine source, not run. **A capability that fails its live check is switched off in `demo/lib/newio/subagents.ts`**, so the tab never offers what does not work:
- Codex `off`: the per-model catalog may override a local `false`.
- Codex team model/effort: precedence against the model's own spawn arguments is unknown.
- Claude Code `team`: gated by a server-side flag; whether teammates are visible to the connector is unknown.
- OpenCode: a sub-agent hitting an "ask" permission rule may hang.
- Whether sub-agents inherit the Newio tool server and so post as the agent.

## Stage 6 — Docs

- `README.md` (Runtime tab section) and `demo/NEWIO-PLAN.md`: the new fields and when they apply.
- `demo/NEWIO-ROLE-PERMISSIONS-PLAN.md`: its planned migrations move to 011/012 (it reserved 009/010).

**Gate:** `pnpm lint:ci`; the `typos` spell check that CI runs.

## Check list (stage 0 and every gate that names it)

```
pnpm lint:ci
pnpm typecheck
pnpm exec tsc -p demo
pnpm --filter use-acp-backend typecheck
pnpm test
pnpm db:up
OBSERVABILITY_DATABASE_URL='postgresql://acp:acp@localhost:5434/acp_observability?sslmode=disable' pnpm --filter use-acp-backend test
node -e "import('./demo/newio-connector/agent-runtime.ts').then(()=>console.log('ok'))"
```
CI runs lint, the `src` typecheck and `pnpm test` only; demo/backend types and backend tests run locally.

## Known limits (unchanged by this work)
- Sub-agent tokens and cost stay credited to the session's model; no engine reports usage per sub-agent.
- Observability's sessions table shows one model per session (the latest).
- A model changed from the conversation menu during a turn relabels that turn, as today.
- Gemini cannot be set through this path (`--model` in Arguments still works).
- With an agent model set, a model typed in the conversation (`/model`) returns to the setting at the next turn.
- Conversations that had a model chosen before this change keep it only while the agent's model is "Not set".

## Decisions taken by default
- "Every agent" = each agent's own Runtime tab; no bulk control.
- Changes reach a session at its next turn.
- Changing the agent's model clears that agent's conversation picks.
- Effort is agent-level only; no per-conversation effort.
- "Not set" means the connector sends nothing.
- Sub-agent option defaults to `agent`.
- Team model is a hard pin on Claude Code and OpenCode, a default on Codex.

## Noticed, left alone
- The idle timer is not re-armed at turn end, so a session that ran a long turn closes early.
- Concurrent `#open` calls can create two sessions for one route key.
- The tab's env text is wrong for an empty env (it inherits the connector's environment).
- `backend/src/newio/queries.ts:169-171` selects `m.role` and `a.role` unaliased; `toMember` may read the wrong one.
- Sub-agent activity is flattened into the parent's turn in Peek and Observability.
