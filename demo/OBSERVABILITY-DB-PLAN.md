# Persist observability to a dockerized Postgres

## Execution settings

**Run this plan on Sonnet 5 (`claude-sonnet-5`) at medium effort.** The plan was produced on Opus 5; the
implementation stages are carried out on Sonnet.

Before starting Stage 1, switch the session with `/model` (pick Sonnet 5) and `/effort` (pick medium).
Claude cannot change these itself. If the session is still on another model or effort level when
execution begins, stop and ask for the switch before touching any file.

## Context

Observability today lives only in the browser tab's zustand store (`src/state/atoms.ts`: `sessionUsage`,
`turnUsages`, `turnTimings`). A reload, a second tab or a dropped connection loses it, and nothing can be
compared across days, agents or models. The goal is a Postgres database that keeps every agent's
observability, an Express backend that bridges it to the frontend, and a dashboard that reads history from
it.

**On the research notes** (`.teams/cca65f77-…/notes`): they cover LangChain memory, not observability.
The only part that applies to observability persistence is the choice of Postgres for data written by more
than one process (here: several browser tabs through the backend), plus the connection-string convention
`postgresql://user:pass@host:port/db?sslmode=disable` (`claude-01.md:36`). Checkpointers, stores, chat
history and file handling are out of scope. The data model comes from the code (Stage 2).

**Decisions already made:**
- The backend is Node + TypeScript + Express in `backend/`.
- The published library (`src/`) gets only a storage-agnostic record callback, with no new dependencies
  and no URLs. The HTTP reporter and the fetchers live in `demo/lib/`.
- The dashboard reads history from the database, with the live store overlaid for anything not yet saved.
  If the backend is down, it shows this tab's data with an "offline" badge.

**Constraints found:**
- Host ports 5432, 5433 and 54320 are already taken by other stacks. **5434** (Postgres) and **3010**
  (backend) are free.
- `pnpm-workspace.yaml` sets `minimumReleaseAge: 20160` (14 days). `express@5`, `pg@8` and their `@types`
  are long-published, so pnpm resolves to versions that old. No other new dependencies.
- Node is v25, so `.ts` runs directly through type stripping, as the bridges already do
  (`node demo/teams-acp/index.ts`). No `tsx` or `ts-node`.
- ACP has no model or agent id on usage data. The library knows only the connection URL and the session's
  config options. Model = the current value of the config option whose `category === "model"` (the same
  rule as `isModelOption` in `demo/lib/model-allowlist.ts:13`). The demo maps URL → agent through
  `AGENT_CONFIGS` (`demo/lib/agents.ts`).

The user's list has two "stage 3"s. The second one (fetch and refresh) is **Stage 4** below.

---

## Stage 1: Docker Compose Postgres

**New `docker-compose.yml`** at the repo root:

```yaml
name: use-acp
services:
  observability-db:
    image: postgres:17-alpine
    container_name: use-acp-observability-db
    environment:
      POSTGRES_USER: ${OBSERVABILITY_DB_USER:-acp}
      POSTGRES_PASSWORD: ${OBSERVABILITY_DB_PASSWORD:-acp}
      POSTGRES_DB: ${OBSERVABILITY_DB_NAME:-acp_observability}
    ports:
      - "127.0.0.1:${OBSERVABILITY_DB_PORT:-5434}:5432"   # loopback only, not the LAN
    volumes:
      - observability-db-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U $${POSTGRES_USER} -d $${POSTGRES_DB}"]
      interval: 5s
      timeout: 3s
      retries: 10
    restart: unless-stopped
volumes:
  observability-db-data:
```

- The defaults are inline, so `docker compose up` works with no env file. Compose reads `.env`, not the
  repo's `.env.local`.
- Add `OBSERVABILITY_DATABASE_URL=postgresql://acp:acp@localhost:5434/acp_observability?sslmode=disable`
  to `.env.example.local`.
- No initdb scripts. The schema is owned by the backend's migrations (Stage 2), because initdb runs only on
  an empty volume, and the volume already exists by then.
- Root `package.json` scripts: `db:up` (`docker compose up -d --wait`), `db:down`, `db:psql`
  (`docker compose exec observability-db psql -U acp -d acp_observability`).

**Run it:** `pnpm db:up`, then `docker compose ps` (healthy), then `pnpm db:psql -c 'select version()'`.

## Stage 1-A: Basic Express backend in `backend/`

A separate pnpm workspace package, so express and pg never enter the published library's dependency tree.

```
backend/
  package.json        name "use-acp-backend", private, type module
  tsconfig.json       NodeNext, noEmit, allowImportingTsExtensions, erasableSyntaxOnly, strict
  vitest.config.ts    environment node
  src/
    config.ts         reads PORT (3010), HOST (127.0.0.1), OBSERVABILITY_DATABASE_URL; fails fast if unset
    db.ts             pg Pool, query helper, closePool()
    app.ts            createApp(pool) -> express app (no listen, so tests use it directly)
    server.ts         listen + SIGINT/SIGTERM graceful shutdown (server.close, pool.end)
    routes/health.ts  GET /api/health -> { status, db: "up" | "down", latencyMs } via SELECT 1
    middleware/error.ts  JSON errors: 400 for validation, 500 without leaking SQL
```

- Dependencies: `express@^5`, `pg@^8`, `zod@^4` (already in the repo). Dev: `@types/express`, `@types/pg`.
- Scripts: `dev` = `node --watch --env-file-if-exists=../.env.local src/server.ts`, `start`, `typecheck`
  (`tsc -p .`), `test`.
- `express.json({ limit: "1mb" })`. Bind to `127.0.0.1`. No CORS: the Vite dev server proxies `/api` →
  `http://127.0.0.1:3010` (add `server.proxy` in the root `vite.config.ts`).
- Repo wiring: add `backend` to `pnpm-workspace.yaml` `packages`, `backend/**` to `biome.json`
  `files.includes`, and `backend/**` to the root vitest `test.exclude` (it runs its own node-env config).
  Root scripts: `backend:dev` = `pnpm --filter use-acp-backend dev`.
- Tests: `backend/src/app.test.ts`: health returns `up` with a stubbed pool and `down` when the query
  throws.

**Run it:** `pnpm backend:dev`, then `curl localhost:3010/api/health` returns `{"status":"ok","db":"up",…}`.
Stop the database, and it returns `db: "down"` with a 503.

## Stage 2: One flexible table for every observability signal

### What the code produces today

| Signal | Source | Grain |
|---|---|---|
| Turn tokens (`TurnUsage`) | `PromptResponse.usage` → `addTurnUsage` | one per turn, optional (many agents send none) |
| Turn timing (`TurnTiming`) | `on_prompt_start` / chunks / tool calls / `on_prompt_response` / `on_rpc_error` | one per turn, every agent |
| Context window + cost (`UsageUpdate`) | `usage_update` notification → `setSessionUsage` | many per session; `cost` is cumulative |
| Teammate spend | Agents Teams `PromptResponse._meta["use-acp/usage"].members` | several per team turn |

Tokens and timing describe the same turn but carry different ids today (`atoms.ts` mints one in
`addTurnUsage` and another in `startTurnTiming`). Stage 3 unifies them.

### Schema: `backend/migrations/001_observability_events.sql`

A single wide event table. `kind` says which column groups are populated, and `attributes` holds anything
agent-specific, so new signals need no migration.

```sql
CREATE TABLE IF NOT EXISTS observability_events (
  id                  text PRIMARY KEY,          -- client-minted: retries are idempotent
  kind                text NOT NULL CHECK (kind IN ('turn', 'context', 'teammate')),
  occurred_at         timestamptz NOT NULL,
  received_at         timestamptz NOT NULL DEFAULT now(),
  parent_id           text,                      -- teammate row -> its team turn (no FK: batches may split)

  -- segmentation
  agent_id            text NOT NULL,             -- "claude", "opencode", … or "unknown"
  agent_name          text,
  model               text,                      -- null when the agent exposes no model option
  session_id          text NOT NULL,
  connection_url      text,

  -- tokens (turn, teammate)
  input_tokens        bigint,
  output_tokens       bigint,
  thought_tokens      bigint,
  cached_read_tokens  bigint,
  cached_write_tokens bigint,
  total_tokens        bigint,

  -- context window + cost (context)
  context_used        bigint,
  context_size        bigint,
  cost_amount         numeric(18, 8),
  cost_currency       text,

  -- timing + outcome (turn, teammate)
  started_at          timestamptz,
  ended_at            timestamptz,
  duration_ms         integer,
  first_chunk_ms      integer,
  tool_calls          integer,
  stop_reason         text,
  error               text,
  interrupted         boolean,

  attributes          jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS obs_session_time ON observability_events (session_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS obs_agent_time   ON observability_events (agent_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS obs_model_time   ON observability_events (model, occurred_at DESC);
CREATE INDEX IF NOT EXISTS obs_kind_time    ON observability_events (kind, occurred_at DESC);
CREATE INDEX IF NOT EXISTS obs_parent       ON observability_events (parent_id) WHERE parent_id IS NOT NULL;
```

Rules the queries rely on (write them as a comment block at the top of the migration):
- **Totals count `kind = 'turn'` only.** A team turn's tokens already include its teammates. `teammate`
  rows are the breakdown, never added on top.
- **Cost is a session's latest `context` row.** ACP `cost` is cumulative per session, so it is never
  summed across rows of one session. It is summed across sessions, per currency.
- `attributes` holds: `agentInfo` (name/version from `initialize`), agy's `runs`/`modelTurns`, teammate
  `role`/`memberName`, and the raw response `_meta` minus the usage breakdown.

**Migration runner:** `backend/src/db/migrate.ts` applies `backend/migrations/*.sql` in filename order
inside a transaction, recording each in `schema_migrations(name, applied_at)`. It runs at server start and
as `pnpm --filter use-acp-backend db:migrate`. This is the only other table, and it is bookkeeping, not
observability.

**Tests:** `backend/src/db/migrate.test.ts`, gated on `OBSERVABILITY_DATABASE_URL` the way the Redis tests
are gated on `REDIS_URL` (`examples/langchain-memory/src/lib/redis-checkpoint-backend.test.ts`). It runs
against a throwaway schema and checks that running the migrations twice is a no-op.

## Stage 3: Save observability to the database

### 3a. Library (`src/`): emit one record per closed turn

New `src/observability.ts`:

```ts
export type ObservabilityRecord =
  | { kind: "turn"; id: string; sessionId: SessionId; connectionUrl: ConnectionUrl;
      occurredAt: number; model: string | null; agentInfo: Implementation | null;
      timing: TurnTiming; usage: Usage | null; meta: Record<string, unknown> | null }
  | { kind: "context"; id: string; sessionId: SessionId; connectionUrl: ConnectionUrl;
      occurredAt: number; model: string | null; agentInfo: Implementation | null;
      usage: UsageUpdate };

export function currentModel(options: SessionConfigOption[] | null | undefined): string | null
```

`currentModel` moves the `isModelOption` rule into the library (the demo then re-uses it).

`src/hooks/use-acp-client.ts`:
- New option `onObservabilityRecord?: (record: ObservabilityRecord) => void`, documented in the README.
- **One turn id.** `addTurnUsage` takes an optional id, and the hook passes the open `TurnTiming.id`, so
  usage and timing share it. That id becomes the database row id, and the overlay dedupes on it.
- Capture `model` at `on_prompt_start`, so a model switch mid-turn doesn't relabel the turn. Keep it on
  the `LiveConnection` entry, keyed by session. Keep `agentInfo` from `on_initialize_response` on the
  entry too.
- A `closeTurn(entry, sessionId, outcome, usage?, meta?)` helper ends the timing, then reads the closed
  timing back from the store by id and emits a `turn` record. It is called from all four places a turn
  ends:
  1. `on_prompt_response`, with usage and `response._meta`
  2. `on_rpc_error` with a `sessionId`
  3. `dropConnectionEntry` (socket closed)
  4. `on_prompt_start` when the previous turn was still open (it closes as `interrupted`)
- `usage_update` emits a `context` record only when `used`, `size` or `cost` changed since the last one
  for that session. Claude streams these, and identical rows are noise.
- A throw inside the callback is caught and logged. Observability must never break a turn.
- Export `ObservabilityRecord` and `currentModel` from `src/index.ts`.

Tests: `src/__tests__/observability.test.ts` (`currentModel`, the change detection) and new cases in
`src/__tests__/use-acp-client.test.ts`, driven through its `FakeWebSocket`: one record per turn for
success, RPC error, socket drop and interrupt; usage and timing share the id; the model is captured at
start; a throwing callback doesn't break the turn.

### 3b. Demo: records → rows → backend

- `demo/lib/observability-events.ts` (pure, tested): `toObservabilityEvents(record, agent)` turns one
  record into 1..n rows in the table's shape.
  - It resolves the agent from `connectionUrl` via `AGENT_CONFIGS`, or `"unknown"`.
  - For a team turn, it expands `meta["use-acp/usage"].members` into `teammate` rows with
    `parent_id = turn id`. Each member is resolved by id against the team specs
    (`demo/teams-acp/teams.ts`): `wsUrl` → agent id, `model` → model, role id and name → attributes.
    GEO members like `geo-visibility` then segment under `claude`.
- `demo/lib/observability-api.ts`: `createObservabilityReporter({ endpoint: "/api/observability/events",
  flushMs: 2000, maxBatch: 100 })`.
  - Queue with batched POSTs. A failed flush stays queued and retries with backoff. The queue is capped
    at 1000 rows; over the cap, the oldest rows drop with a console warning.
  - Flushes on `pagehide` with `fetch(…, { keepalive: true })`.
  - Exposes `pending()` (rows not yet saved) and `subscribe(listener)` (fires after each successful
    flush).
- `demo/acp-demo.tsx`: create the reporter once and pass
  `onObservabilityRecord: (r) => reporter.push(toObservabilityEvents(r, agentFor(r.connectionUrl)))`.

### 3c. Backend: `POST /api/observability/events`

- `backend/src/routes/events.ts`: a zod schema per row (`kind` discriminates which fields are required).
  Body `{ events: Row[] }`, 1–500 rows.
- Insert in one statement with no SQL string building:
  `INSERT INTO observability_events SELECT * FROM jsonb_populate_recordset(null::observability_events, $1::jsonb) ON CONFLICT (id) DO NOTHING`.
- Returns `{ received, inserted }`. A duplicate id counts as received, not inserted, so retries are safe.
- Tests: validation rejects a bad row with a 400 and names the field; the gated DB test inserts a batch
  twice and gets one copy.

## Stage 4: Fetch observability and refresh the dashboards

### 4a. Backend read endpoints (`backend/src/routes/observability.ts`, `backend/src/queries/*.ts`)

All endpoints take the common filters `from`, `to`, `agentId`, `model`, `sessionId` (zod-validated,
parameterized).

| Endpoint | Returns |
|---|---|
| `GET /api/observability/summary?groupBy=agent\|model\|session` | One row per group: turns, token sums, `costsByCurrency`, median and p95 duration (`percentile_cont`), median first chunk, tool calls, errors, `lastAt` |
| `GET /api/observability/sessions` | Per-session rollup in the shape of `SessionAggregates` (`demo/lib/usage.ts:130`), plus the latest context row via `DISTINCT ON (session_id)`, so the existing table renders it unchanged |
| `GET /api/observability/turns?sessionId=&limit=50&before=` | Turn rows, newest first, each with its `teammate` children, keyset-paginated |
| `GET /api/observability/filters` | Distinct agents (id + name) and models seen, for the dropdowns |

The queries follow the Stage 2 rules: totals from `kind = 'turn'`, and cost from the latest context row
per session, summed per currency. Tests use the gated DB and seed a fixture with two agents, two models, a
team turn with teammates, and cost in two currencies. They assert that grouping by agent, model and
session each gives the right totals, and that teammates are never double-counted.

### 4b. Frontend fetch and refresh

- `demo/lib/observability-api.ts` (same module as the reporter): `fetchSummary`, `fetchSessions`,
  `fetchTurns` and `fetchFilters`, typed to the backend's response shapes.
- `demo/hooks/use-observability-history.ts` handles refresh. It fetches on mount and when filters change,
  refetches right after each reporter flush (`subscribe`), and polls every 15s while
  `document.visibilityState === "visible"`. It aborts stale requests with `AbortController` and exposes
  `{ data, status: "loading" | "ok" | "offline", lastUpdatedAt, refresh }`.
- `demo/lib/observability-merge.ts` (pure, tested): `overlay(history, pendingRows)` adds the reporter's
  unsaved rows to the server's rollups, skipping any id the server already returned. When the backend is
  offline, it falls back to today's in-memory `sessionAggregates`.

### 4c. Dashboard and sheet

- `demo/components/observability-dashboard.tsx`
  - Reads the merged data instead of the store maps.
  - Adds a **Group by** selector (Agent / Model / Session) backed by `/summary`, and a **Model** filter
    next to the existing agent filter.
  - Shows a "last updated" time, a refresh button, and an "offline: this tab only" badge.
  - Reset Telemetry stays scoped to the in-memory store, and its dialog says it does not delete saved
    history.
- `demo/components/observability-sheet.tsx`: the active session's row comes from `/sessions`, overlaid.
  Turn history comes from `/turns` with "load older", so a reloaded page still shows past turns.
- The existing formatting and aggregation helpers in `demo/lib/usage.ts` are reused as they are.

---

## Critical files

- **New:** `docker-compose.yml`, `backend/**`, `src/observability.ts`,
  `demo/lib/observability-{events,api,merge}.ts`, `demo/hooks/use-observability-history.ts`
- **Modified:** `src/hooks/use-acp-client.ts`, `src/state/atoms.ts` (`addTurnUsage` id), `src/index.ts`,
  `demo/acp-demo.tsx`, `demo/components/observability-{dashboard,sheet}.tsx`,
  `demo/lib/model-allowlist.ts` (re-uses `currentModel`), `vite.config.ts` (proxy, test exclude),
  `pnpm-workspace.yaml`, `biome.json`, `package.json` (scripts), `.env.example.local`, `README.md`

## Verification

After each stage, all of these must pass before the next one starts: `pnpm test`, `pnpm typecheck`,
`pnpm lint:ci`, `npx tsc --noEmit -p demo`, `pnpm --filter use-acp-backend typecheck` and
`pnpm --filter use-acp-backend test`. Also boot the backend with plain `node`; the observability plan found
that only a real boot catches a bad `.ts` import under type stripping.

Stage-specific checks:
1. **Stage 1:** `pnpm db:up`, then `docker compose ps` shows the container healthy. `pnpm db:psql -c
   'select version()'` answers, and the port is bound to 127.0.0.1 only.
2. **Stage 1-A:** `curl localhost:3010/api/health` returns `db: "up"`. With the database stopped, it returns
   `db: "down"` and a 503. Ctrl-C shuts the server down cleanly.
3. **Stage 2:** `\d observability_events` in psql matches the migration, and re-running `db:migrate`
   applies nothing.
4. **Stage 3 (live):** with the dev server, backend and bridges running, send one short prompt each to
   Claude Code (`:3003`) and opencode (`:3006`), then query:
   `select kind, agent_id, model, session_id, total_tokens, duration_ms from observability_events order by
   occurred_at desc limit 10;`
   Expect a `turn` row per prompt: Claude's with tokens and context rows, opencode's with timing only.
   Stop the backend mid-session, send a prompt, restart it, and check that the queued row arrives.
5. **Stage 4 (live):** reload the page, and the dashboard still shows those turns. Group by agent, model
   and session, and the totals match the SQL above. Send a prompt, and the dashboard updates within a flush
   without a manual refresh. Stop the backend, and the offline badge appears with the tab's data still
   visible.

Each stage lands as its own commit, in the repo's conventional-commit style. When the work is done, a
`demo/OBSERVABILITY-DB-PLAN.md` with a filled-in "What was built" section is committed alongside, following
`demo/OBSERVABILITY-PLAN.md` and `demo/KEEP-ALIVE-PLAN.md`.

---

## What was built

All four stages are implemented, on `feat/stay-alive-sessions-persistence`, as granular commits.
Gates at the end: `pnpm lint:ci`, `pnpm typecheck`, `npx tsc --noEmit -p demo` and the backend
typecheck are clean; **380 root tests pass (2 skipped)** and **67 backend tests pass**, the backend's
database tests running against the real Postgres in throwaway schemas.

### Stage 1 and 1-A: Postgres and the backend

`docker-compose.yml` runs `postgres:17-alpine` on `127.0.0.1:5434`, with a healthcheck and a named
volume; `db:up`, `db:down` and `db:psql` wrap it. `backend/` is its own pnpm workspace package
(Express 5, `pg`, `zod`), run directly on Node's type stripping, bound to loopback on `:3010`, with
`GET /api/health`. The Vite dev server proxies `/api` to it. Verified by booting it with plain
`node`: health reports `up`, then `down` with a 503 when the database is stopped, recovers when it
returns, and shuts down cleanly on Ctrl-C.

### Stage 2: one table

`observability_events` holds turns, context snapshots and Agents Teams teammate rows, segmented by
agent, model and session, with a `jsonb` column for anything agent-specific. The two rules every
query depends on are written at the top of the migration: totals count `turn` rows only, and a
session's cost is its latest costed snapshot, never a sum. A small runner applies migrations in order
under an advisory lock and the server runs it at startup, failing fast with the reason if it cannot.

### Stage 3: saving

`useAcpClient` gained `onObservabilityRecord`, emitting one record for every turn that ends (a
response, a failed prompt, a dropped socket, or being interrupted by the next prompt) and one when a
session's context window or cost changes. A turn now has one id across its timing and usage, and that
id is the database key. The demo maps records to rows (expanding a team turn's members into
`teammate` rows), and a reporter batches, queues while the backend is down, backs off, drops a batch
the backend refuses outright, and fires what is left with `keepalive` on `pagehide`.
`POST /api/observability/events` validates each row by kind and inserts with `ON CONFLICT DO NOTHING`,
so a retry stores nothing twice.

### Stage 4: reading

`/summary` (by agent, model or session), `/sessions`, `/turns` (keyset-paginated, with team members
attached) and `/filters`, all taking `from`, `to`, `agentId`, `model` and `sessionId`. The response
types live in an import-free `backend/src/contract.ts` that the demo imports directly. The dashboard
reads them through `useObservabilityHistory`, which refetches on filter change, after each save and on
a 15s timer while visible, and discards any answer to a superseded request.

### Deviations from the plan

- **Sheet and turn inspector join history to the live store by turn id** instead of overlaying the
  reporter's queue. Ids are shared now, so a turn the tab has seen and the database has saved is one
  turn, with no dependence on what has been delivered. Only the dashboard's cross-session aggregates
  use the pending-row overlay, because there is no per-turn data to join on.
- **Medians in the overlay are approximate** until the next refetch: one extra sample cannot move an
  existing median, so a pending turn updates counts, tokens, slowest and tool totals exactly and leaves
  the median alone. A session with no finished turn takes the pending turn's own value.
- **Group by agent or model is disabled offline.** Offline there is only the tab's memory, which has
  no per-turn model to group by; the session table is unchanged.
- **Only a failed prompt now ends the open turn.** Before, any RPC error carrying a session id
  (a failed `setSessionMode`, say) closed it as an error, which would have produced false error
  records.
- **Only `currentModel` is public API.** `isModelOption` moved into the library but is imported by
  path from the demo; the public export snapshot gained just the one name.
- **Turn ids are `crypto.randomUUID()`** rather than timestamp plus `Math.random()`, since they are
  keys shared by every tab.
- **The inspector lists every turn**, not only those with token usage, so an agent that reports none
  no longer shows an empty table beside a session that plainly had turns.

### Bugs found and fixed along the way

- `tsc -p demo` was not part of the earlier keep-alive gate and caught four real bugs from that work:
  the header Disconnect passed the click event as the URL, the agent status dots read
  `connection.status` instead of `connection.state.status`, the sidebar keyed timings with the SDK's
  `SessionId` rather than the branded one, and the demo indexed the hook's already-narrowed
  `turnTimings` array like a record so the working indicator never lit.
- The dashboard did not scroll: its `ScrollArea` is a `flex-1` item without `min-h-0`, so it grew to
  its content height and `main`'s `overflow-hidden` clipped the rest. Measured in a 560px window,
  the viewport went from 633/633 to 361/633 and scrolls to the end.

### Verified live, and what was not

Verified against real services: a prompt to Claude Code through the real UI produced a `turn` row
(tokens, timing, model `sonnet`, agent info) and two `context` rows, one carrying the cost forward; a
fresh tab with an empty in-memory store then showed that session from Postgres (22.4k tokens,
$0.0587); the dashboard later showed OpenCode and Antigravity sessions too, from prompts sent in a
separate browser; the "Offline · this tab only" fallback rendered when the backend's read routes did
not yet exist; the scroll fix at a short and a tall window.

**Not verified in a browser:** the group-by and model-filter controls (unit-tested and tested against
the API, but not clicked), that a prompt sent while the dashboard is open updates it without a manual
refresh, the sheet after a reload, and Agents Teams team-turn rows end to end (the mapping is unit
tested with a fixture). The usage sheet's own `ScrollArea` uses the same `flex-1` pattern that broke
the dashboard and probably has the same bug; it was not measured or changed.
