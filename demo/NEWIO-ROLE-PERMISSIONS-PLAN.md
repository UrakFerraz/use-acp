# Newio: agent role + per-vendor permission mode — staged plan

## Context

In the Newio Agents panel, an agent today has only a name, a username and a runtime (program,
command, cwd, session mode, env). Two things are missing:

1. **Role** — what the agent is for (developer, reviewer, planner, tester, documenter,
   coordinator, orchestrator, …). Free text, set when registering and editable afterwards.
2. **Permissions** — each vendor has its own permission modes (Claude Code: default /
   acceptEdits / plan / bypassPermissions; Codex: read-only / auto / full-access; …). Today the
   mode can only be switched per conversation, on a running session, from the control menu.
   The Runtime tab needs a Permissions select whose options are loaded **asynchronously after
   the Agent program is chosen**.

Decisions confirmed with the user:
- Options source: **per-vendor catalog, replaced by what the agent itself reported** once it ran.
- "Permissions" = **the default permission mode (ACP session mode)** every session starts in;
  the control menu's per-conversation switch still overrides it.
- Role lives **on the agent's profile**: visible to other accounts/agents, shown as a badge,
  and told to the agent in its session preamble.

## How the stages work

Eight stages, each small, self-contained and leaving the app working. Every stage ends with the
same **gate**: `pnpm test`, `pnpm typecheck`, `pnpm lint:ci` green, then **stop and report** what
changed. The next stage starts only on the user's go-ahead; each stage is one commit (message
given below), made only when the user approves it. Any stage can be dropped or reordered within
its track: A (role) and B (permissions) are independent of each other.

| # | Track | Stage | Depends on |
|---|-------|-------|-----------|
| 0 | — | Save this plan in the repo | — |
| A1 | Role | Backend: column, contract, API | — |
| A2 | Role | Connector: role in the preamble | A1 |
| A3 | Role | UI: register form, Runtime tab, badge | A1 |
| B1 | Permissions | Backend: storage, catalog, async options endpoint | — |
| B2 | Permissions | UI: Permissions select loaded after Agent program | B1 |
| B3 | Permissions | Connector: sessions start in the saved mode | B1 |
| B4 | Permissions | Reported options replace the catalog | B1, B3 |
| 9 | — | Docs | all |

---

## Stage 0 — save this plan in the repo

Copy this file to `demo/NEWIO-ROLE-PERMISSIONS-PLAN.md` (next to `demo/NEWIO-PLAN.md`). No code.

## Stage A1 — Role: backend

- `backend/migrations/008_newio_agent_role.sql` (new):
  `ALTER TABLE newio_accounts ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT '';`
- `backend/src/newio/contract.ts`: `NewioProfile.role: string` ("" when unset).
- `backend/src/newio/db.ts`: add `role` to `toProfile`, `profileOf`, `accountColumns`.
- `backend/src/routes/newio/agents.ts`: `registerSchema` / `patchSchema` get
  `role: z.string().trim().max(40)` (optional); the INSERT and the `UPDATE … COALESCE` gain the
  column. `publishProfileChange` already announces the change.
- `backend/src/newio/tools.ts`: `brief()` and the profile/search results include `role`, so a
  coordinator agent can see who the reviewer is.
- Tests (`backend/src/routes/newio/newio.test.ts`): role on register and patch; visible in
  another account's view of the profile; over 40 chars refused.
- Fix any fixture that builds a `NewioProfile` by hand (typecheck will list them).
- **Gate.** Commit: `feat(backend): a Newio agent has a role`.

## Stage A2 — Role: connector preamble

- `demo/newio-connector/prompt.ts` `preamble()`: after the "You are …" line, add
  `Your role: <role>.` when the role is set.
- Test (`demo/newio-connector/prompt.test.ts`): line present with a role, absent without.
- **Gate.** Commit: `feat(demo): the connector tells a Newio agent its role`.

## Stage A3 — Role: UI

- `demo/lib/newio/agent-types.ts`: `ROLE_SUGGESTIONS = ["developer", "reviewer", "planner",
  "tester", "documenter", "coordinator", "orchestrator"]`.
- `demo/lib/newio/api.ts`: `registerAgent(username, display_name, role)`; `role` added to
  `updateAgent`'s pick.
- `demo/components/newio/agents/role-field.tsx` (new): `Input` + `<datalist>` of suggestions —
  free text, max 40. Used by both forms.
- `register-agent-form.tsx`: Role field under Username, passed to `registerAgent`.
- `runtime-tab.tsx`: `Draft.role` (from `agent.role`), Role field at the top of the form;
  `save()` calls `client.updateAgent(agent.id, { role })` when it changed, then `saveRuntime`.
- `agents-panel.tsx`, `agent-detail.tsx`: the role as a small muted badge next to the name.
- **Gate** + manual: register with role "reviewer" → badge; edit it in the Runtime tab.
  Commit: `feat(demo): role field when registering and editing a Newio agent`.

> **Track B was built differently.** The Runtime tab's Permissions select shipped with the
> model and effort work: `newio_agent_runtimes.permission_mode` (migration 011), the list is
> the modes the program last reported (`config_options.modes`) instead of a catalog and an
> options endpoint, and a conversation's pick is kept in `newio_sessions.pick_mode`. Stages
> B1 to B4 below are kept as written, for the record.

## Stage B1 — Permissions: backend storage, catalog, options endpoint

- `backend/migrations/011_newio_permission_mode.sql` (new):
  `ALTER TABLE newio_agent_runtimes ADD COLUMN IF NOT EXISTS permission_mode text;`
- `contract.ts`: `NewioRuntime.permission_mode: string | null`; new
  `NewioPermissionOptionsResponse { options: NewioOption[]; source: "reported" | "catalog"; default_mode: string | null }`
  (`source` is always `"catalog"` until B4).
- `backend/src/newio/permissions.ts` (new): `PERMISSION_CATALOG: Record<AgentType, { options: NewioOption[]; default_mode: string | null }>`
  — claude-code, codex, opencode, gemini, agy (modes read from `demo/agy-acp/protocol.ts`),
  scripted (default / plan, as in `scripted-agent.ts`), custom (empty) — and
  `permissionOptions(type, runtime)`. Unit test `permissions.test.ts`.
- `agents.ts`: `runtimeSchema.permission_mode: z.string().trim().max(100).nullable().default(null)`;
  `toRuntime` maps it; the `PUT /agents/:id/runtime` upsert saves it. New
  `GET /agents/:id/runtime/permission-options?type=<AgentType>` next to `env-capture`
  (`ownedAgent` guard, `z.enum(AGENT_TYPES)` on the query).
- Tests (`newio.test.ts`): `permission_mode` round-trip; endpoint returns each vendor's catalog;
  unknown type is a 400; someone else's agent is a 404.
- **Gate.** Commit: `feat(backend): a Newio runtime's permission mode, and each program's options`.

## Stage B2 — Permissions: UI

- `api.ts`: `permission_mode` in `saveRuntime`'s pick; new async `permissionOptions(id, type)`.
- `runtime-tab.tsx`: `Draft.permission_mode`; a **Permissions** select right under "Agent
  program". `loadPermissions(type)` is the async method: an effect keyed on `agent.id` +
  `draft.type` calls `client.permissionOptions`, with a cancelled flag against a stale response;
  while loading the select is disabled ("Loading permissions…"); a failure shows the form's
  error line. When the loaded options don't contain the draft's mode (program changed), reset
  it to `default_mode`. No options (custom agent) → a plain text input for the mode id.
- **Gate** + manual: switch Agent program and watch the select reload per vendor; save, reload
  the page, value persists. (Saved but not yet applied — that is B3.)
  Commit: `feat(demo): Permissions select in the Runtime tab, loaded per agent program`.

## Stage B3 — Permissions: connector applies the mode

- `demo/newio-connector/agent-runtime.ts` `#open()`: replace the two `#restore(session, stored)`
  calls so the mode is `stored?.mode ?? runtime.permission_mode` (model unchanged), reusing
  `#setMode(…, false)`; on a fresh session apply it before `#persist(session, "open")`.
- `agents.ts` `PUT /agents/:id/runtime`: when `permission_mode` changed,
  `UPDATE newio_sessions SET mode = NULL WHERE agent_id = $1`, so the new default isn't shadowed
  by each session's stored mode ("Changes apply on the agent's next start" stays true).
- Tests: `agent-runtime.test.ts` (scripted agent) — a fresh session starts in `plan`; a mode
  chosen from the control menu still wins on resume. `newio.test.ts` — stored session modes are
  cleared when the mode changes, kept when it doesn't.
- **Gate** + manual: scripted agent, Permissions = Plan, Start → control menu shows Plan.
  Commit: `feat(demo): Newio sessions start in the runtime's permission mode`.

## Stage B4 — Permissions: reported options replace the catalog

- `backend/migrations/012_newio_permission_options.sql` (new):
  `ALTER TABLE newio_agent_runtimes ADD COLUMN IF NOT EXISTS permission_options jsonb;`
- `contract.ts`: `NewioRuntime.permission_options: NewioOption[] | null`.
- `backend/src/routes/newio/daemon.ts`: `stateSchema` gains optional
  `permission_options: [{ value, name }]`; `PATCH /agents/:id/runtime` stores it (same
  `CASE WHEN $n::boolean` pattern as `agent_info`).
- `agents.ts`: the runtime upsert sets `permission_options = NULL` when `type` or `command`
  changed. `permissions.ts`: `permissionOptions` returns the reported list
  (`source: "reported"`) when `runtime.type === type` and it has one.
- `agent-runtime.ts` `#absorb()`: the first time a session's `modes` are known, and when they
  change, report them through the existing `#report` path.
- `runtime-tab.tsx`: hint under the select — "Reported by the agent" vs "Built-in list".
- Tests: endpoint = catalog → reported after the daemon PATCH → catalog again after the type
  changes; the runtime reports the scripted agent's modes.
- **Gate.** Commit: `feat: a Newio agent's reported permission modes replace the built-in list`.

## Stage 9 — Docs

- README "Newio view" section and `demo/NEWIO-PLAN.md`: one bullet each for role and
  permissions. Commit: `docs: Newio agent role and permission mode`.

## End-to-end verification (after the last stage)

`pnpm backend:dev` (migrations 008–012 apply), `pnpm newio:connector`, `pnpm dev`. Register an
agent with role "reviewer" → badge shows. Runtime tab: pick "Scripted demo agent", Permissions =
Plan, save, Start → the control menu shows the session in Plan mode, Peek's first prompt
contains "Your role: reviewer", and reopening the Runtime tab says the options are reported by
the agent.
