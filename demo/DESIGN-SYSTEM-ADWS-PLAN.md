# Design-system ADWs for launchpad: staged plan

## Context

The Software Factory (`demo/software-factory-acp`) should drive two new ADWs inside `/home/urak/dev/launchpad`:

1. **`ds_component`**: you send a prompt, with or without attachments, asking for a component. The ADW builds the React component in the Portinari design system, following the styleguide. It writes the component's docs, a reusable Strapi component and a Strapi dynamic-zone block for it, and registers the block so pages can render it.
2. **`ds_landing`**: you send a prompt, screenshots or references. The ADW plans a landing page made only of components that already exist. It creates a new Strapi **single type** whose sections are a `dynamic_zone`, and a Next route that reads that single type. A content agent fills the single type as a **draft** through Strapi's MCP server. QA checks the draft preview in a real browser.

Rule for both: **reuse existing components first**. A new component always ships with its docs.

### What exploration found

**Launchpad**
- The styleguide is Portinari. The `DESIGN/` folder (tokens.css, styleguide.html, components.html, PLANO.md) was ported to `next/components/portinari/*` with its own Tailwind config (`next/tailwind.portinari.config.ts`) and styles in `next/styles/portinari/*.css`.
- The only Portinari page is `app/(portinari)/lancamentos`. It reads local JSON, not Strapi.
- There are no component docs, no styleguide route in Next and no tests.
- The older LaunchPad dynamic-zone pattern is still there:
  - Strapi side: the `dynamic-zone.*` components, the page `schema.json` and `page-populate.ts`.
  - Next side: the `componentMapping` in `components/dynamic-zone/manager.tsx`.
- Strapi is 5.58. Its built-in MCP server (`@strapi/core` `services/mcp`) is **off by default** (`server.mcp.enabled`).
  - It serves `/mcp`, authenticated with a Bearer admin API token.
  - It derives tools per content type: `get_/write_/publish_/discard_<slug>_draft` for single types, plus upload tools.
  - It cannot create schemas, so schemas are written as files. That's how the repo keeps them in git anyway.
- Next calls Strapi with no token, so a new single type needs the public role's `find` permission.
- Draft preview goes through `next/app/api/preview/route.ts` (`PREVIEW_SECRET`, `status=draft`).

**Factory**
- An ADW is defined in four places:
  - an entry in `adw-catalog.ts`
  - `adws/<id>.ts`, registered in `adws/index.ts`
  - `KANBAN_ADW_IDS` in `backend/src/kanban/contract.ts`
  - the chooser `RULES` in `demo/kanban-worker/chooser.ts`
- Engine, model and effort are set per **role** in a roster YAML, not per phase.
- Gaps to close first:
  - `AcpMember.newSession` always sends `mcpServers: []` (`demo/teams-acp/acp-member.ts:172`).
  - `thinkingToEffort` (`config.ts:255`) collapses `xhigh` and `max` into `high`.
  - The factory declares `image: false` and keeps only the text of a prompt.
  - agy ignores MCP servers and takes its effort as part of the model id.

### Decisions (from you)
- **Landing, missing component** (changed after stage 2): the run does **not** stop. It builds the page from the components that exist and leaves each missing section out (no placeholder on the page). It writes `MISSING-COMPONENTS.md` next to the page route, one entry per missing component, each ready to paste as a `ds_component` request. The run's final message names the missing components and that file. The run is accepted when the page itself passes. No kanban cards are created.
- **Strapi content**: a separate `content_editor` role on Claude Opus, medium effort, with only the Strapi MCP server. It writes the draft and never publishes.
- **Tests**: fixed commands run lint, `tsc --noEmit` and a JSON check of the schemas. Then the Opus-high reviewer checks the work. No new test setup in launchpad.
- **Launchpad git**: work happens on a local branch `feat/factory-design-system`. Nothing is pushed; its only remote is upstream strapi/launchpad.
- **Landing structure**: one new single type per landing page, as you asked.

### Model matrix (roster `sssf.design-system.config.yaml`)

| Role | Engine / model | Thinking | MCP | Phases |
|---|---|---|---|---|
| `ds_planner` | claude / opus | **xhigh** | none | plan |
| `ds_builder` | agy / neon, high variant (exact id read from `agy models` in stage 4) | (in the model id) | none | build, fix, revise |
| `ds_reviewer` | claude / opus | high | none | review (after the fixed `verify_*` commands) |
| `content_editor` | claude / opus | medium | strapi (http) | content (landing only) |
| `ds_qa` | claude / opus | medium | playwright (stdio, headless) | qa |
| `committer` | opencode / hub default (omniroute) | default | none | commit_message, then the factory's fixed `commit` step |

## Stages

Two branches: use-acp `feat/design-system-adws` (from `feat/process-guardian`) and launchpad `feat/factory-design-system`.

The plan is saved as `demo/DESIGN-SYSTEM-ADWS-PLAN.md` in use-acp.

| # | Repo | Stage | Touches | Visible effect | Checkpoint |
|---|---|---|---|---|---|
| 1 | use-acp | MCP servers per role + real xhigh | `software-factory-acp/config.ts`, `member-pool.ts`, `teams-acp/acp-member.ts`, `teams-acp/session-config.ts`, tests | A roster role can declare `mcp_servers`. Claude receives `xhigh`. | unit tests: config parses `mcp_servers` and expands `${ENV}`; AcpMember passes them to `newSession`; the default stays `[]` (teams, kanban and Newio unchanged); effort fallback xhigh→high |
| 2 | use-acp | Attachments | `software-factory-acp/index.ts`, `prompts.ts`, demo prompt input + `acp-demo.tsx` | You can paste or drop images in chat for the factory. They are saved to `.factory/sessions/<run>/attachments/` and listed in the request as `{{attachments}}`. | test: image blocks become files and paths; a text-only prompt is unchanged |
| 3 | launchpad | Foundation | `strapi/config/server.ts` (mcp.enabled), `strapi/src/components/{portinari,portinari-sections}/`, `next/components/portinari/sections/` (registry + `SectionZone`), component docs + `app/(portinari)/design-system/` catalog route, `.factory/playbooks/*.md`, `.env.example` entries | Strapi `/mcp` answers. `/design-system` lists components with their docs and demos. An empty zone renders. | `yarn lint`, `tsc --noEmit` in next; Strapi starts; `curl -H "Authorization: Bearer …" :1337/mcp` lists tools |
| 4 | use-acp | Roles, prompts, outputs, gates | `configs/sssf.design-system.config.yaml` (+ `CONFIG_PRESETS`), `prompts/{ds_planner,ds_builder,ds_reviewer,content_editor,ds_qa,committer}/`, `data-types.ts`, `gates.ts`, tests | The new preset appears in the sidebar roster picker. | `config.test` (preset list), gate tests, `pnpm test/typecheck/lint:ci` |
| 5 | use-acp | ADW `ds_component` | `adw-catalog.ts`, `adws/ds-component.ts`, `adws/index.ts`, `backend/src/kanban/contract.ts`, `kanban-worker/chooser.ts`, `adws.test.ts` | The ADW appears in the picker and the kanban sheet. | scripted runs: green path, red verify then fix, review rejects then revise, QA fails then fix; catalog and contract tests |
| 6 | both | First real component run + backfill | launchpad only (made by the factory) | One new component and one existing section adopted (e.g. `cta-band`), each with docs, a Strapi component and a registry entry | you check `/design-system`, the Strapi admin and the commits. Then the remaining Portinari sections go in as kanban cards (adopt mode). |
| 7 | use-acp | ADW `ds_landing` | `adw-catalog.ts`, `adws/ds-landing.ts`, `missing-components.ts` (renders the doc), the same contract and chooser files, tests | The ADW appears in the picker. | scripted runs: missing components → page built without them, `MISSING-COMPONENTS.md` written and named in the final message, run accepted; green path with none missing (no file); QA fails then fix |
| 8 | both | First real landing run | launchpad (made by the factory) | A landing built from a prompt and a screenshot, stored in Strapi as a draft and shown through `/api/preview` | you open the preview; draft-only status is confirmed in the Strapi admin |

### Rules for each stage
- Each stage ends with `pnpm test` (vitest `--maxWorkers=2`), `pnpm typecheck`, `pnpm lint:ci` and the backend tests when the backend changed.
- One commit per stage. The message is in pt-BR with an `area:` prefix and ends with the Co-Authored-By line.
- Only the stage's own hunks are staged, because the tree has unrelated edits.
- Stop at each checkpoint for you to review.
- Push use-acp to `fork` only at the end. Never push launchpad.
- Hub changes (stages 1, 2, 5, 7) need a restart of the :3009 Software Factory pane, which you do. Nothing touches your backend's migrations, since no new tables are planned.

## Design

### 1. Factory: MCP servers per role and real xhigh
- **Roster field.** `AgentSchema` (`config.ts`) gets `mcp_servers` (an optional array). It uses the ACP shapes:
  - `{type:"http", name, url, headers:[{name,value}]}`
  - `{name, command, args, env}` for stdio

  `${VAR}` in a value is expanded from the factory hub's environment when the roster loads. A missing variable fails the run before it starts, and the error names the variable.
- **Passing it through.** `MemberPool` gives the role's list to `AcpMember`. The `AcpMember` constructor takes an optional `mcpServers` (default `[]`) and passes it to `newSession`. `demo/newio-connector/agent-runtime.ts` (`#mcpFor`) is the reference implementation. This keeps teams, kanban and Newio unchanged; add a test that guards it.
- **Effort.** `thinkingToEffort` returns an ordered list of preferences:
  - `xhigh` → `["xhigh","high"]`
  - `max` → `["max","xhigh","high"]`

  `#applyPreferences` tries each value with `matchConfigValue` until one matches. Update the test at `config.test.ts:160`.

### 2. Factory: attachments
- The factory advertises `promptCapabilities.image: true`.
- `index.ts` writes each `image` block to `<workspace>/.factory/sessions/<runId>/attachments/NN.<ext>`. A `resource_link` stays as `@uri`.
- `input.attachments: string[]` holds paths relative to the workspace. Prompts render them as `{{attachments}}`. Claude roles read images with Read; URLs in the text are references the planner may fetch.
- The demo prompt box accepts pasted and dropped images only when the connected agent says `image: true`.
- Kanban cards stay text only. A card can name image paths in its description.

### 3. Launchpad foundation (stage 3, done by hand, not by the factory)
- **Strapi MCP.** Turn it on in `strapi/config/server.ts`: `mcp: { enabled: env.bool('STRAPI_MCP_ENABLED', true) }`. You create an admin API token in the Strapi admin. The factory hub reads it as `LAUNCHPAD_STRAPI_TOKEN`, documented in use-acp `.env.example.local`.
- **Strapi component categories.**
  - `portinari.*` holds reusable building blocks: `portinari.cta-link`, `portinari.media`, `portinari.heading`, …
  - `portinari-sections.*` holds blocks that may go in a dynamic zone. They reuse the `portinari.*` ones.
- **Next section registry.**
  - `next/components/portinari/sections/registry.ts` maps a section's `__component` uid to an adapter. The adapter maps Strapi fields to the Portinari component's props, using `strapiImage` for media.
  - `SectionZone` is a server component that renders `dynamic_zone` through the registry. An unknown uid renders nothing in production and an error notice in draft mode.
  - It is modeled on `components/dynamic-zone/manager.tsx` but kept separate from it, because LaunchPad pages keep their own manager.
- **Component docs.** Each Portinari component gets:
  - `<name>.md`, its doc: purpose, when to use it and when not, props, tokens used, a11y notes, and the Strapi component it's paired with
  - `<name>.demo.tsx` with examples

  The `app/(portinari)/design-system/[component]` route renders both. It is how QA sees a component and how the reviewer checks that the docs exist.
- **Playbooks** in launchpad `.factory/playbooks/`. These are what the roles read:
  - `design-system.md`: tokens only, no raw hex; which Portinari primitives exist; Tailwind portinari config
  - `component.md`: the files to touch for create and adopt modes, the doc template, the Strapi JSON conventions
  - `landing.md`: single-type layout, populate middleware, public `find` permission bootstrap, preview mapping in `strapi/config/admin.ts`, route under `app/(portinari)/<slug>`
- **Quality commands.** Set in the roster's `quality:` field, because detection would find the root `yarn` scripts. `next lint` no longer exists in Next 16 and ESLint is broken there, so:
  - typecheck: `[node, next/node_modules/typescript/bin/tsc, --noEmit, -p, next]`
  - lint: `[node, .factory/check-format.mjs]` (Prettier on the files the run changed; the repo has 24 older unformatted files)
  - test: `[node, .factory/check-strapi-schemas.mjs]` (every schema/component JSON parses, every component and dynamic-zone uid exists, and every `portinari-sections.*` has its `.tsx`, `.adapter.ts`, `.md`, `.demo.tsx`, registry, catalog and demo entries)
- **Protected files.** The launchpad roster protects `.factory/` and `strapi/.env*`.

### 4. Roles, outputs and deterministic gates
- **New envelopes** in `data-types.ts`:
  - `ComponentPlanOutput`: mode `create|adopt`, reuse decisions with the reasons, files, Strapi uids
  - `LandingPlanOutput`: slug, an ordered list of sections (existing components only), `missing_components[]`. Each missing entry has a name, purpose, where it would go (after which section), what the request or attachment showed, suggested props and Strapi fields, and the attachment it came from
  - `ContentOutput`: the draft written, its `documentId`, and `status:"draft"`
  - `QaOutput`: passed, problems found, screenshot paths under `context_handoff/qa/`
  - `CommitMessageOutput`: the commit message
- **New gates** in `gates.ts`:
  - `componentDocsExist`: every new `.tsx` under `components/portinari/` has a `.md` and a `.demo.tsx` next to it
  - `sectionRegistered`: every new `portinari-sections.*` JSON has a registry entry
  - `reusePlanCited`: a plan with mode `create` must name the existing components it looked at
  - `draftOnly`: the content envelope's status is `draft`
- **Prompts.** Role prompts in `prompts/<role>/{system,user}.md` stay generic. Every project-specific rule lives in the target repo's `.factory/playbooks/`.
- **Commit.** `committer` (OpenCode) only writes the message; it has `writes: []`. The fixed `commit` step uses it, so git stays deterministic.

### 5. `ds_component` phases
`request` → `plan` (ds_planner) → `build` (ds_builder) → `verify_i`/`fix_i` (×3) → `review_i`/`revise_i` (×2) → `qa` (ds_qa opens `/design-system/<name>`) → `fix_qa` (optional) → `commit_message` (committer) → `commit`

- QA failures go back to the builder once, followed by `verify_qa`.
- QA needs `next dev` on :3000. A `preflight` code step checks :3000 and :1337/_health and stops early with a clear message if either is down. You run `yarn dev` in launchpad, e.g. in a tmux `av` window `launchpad`.
- Adopt mode skips the React code: only the doc, demo, Strapi component and registry entry are written.

### 6. `ds_landing` phases
`request` → `preflight` (Strapi, `/mcp` with the token, Next) → `plan` (ds_planner) → `document_missing` (code; runs only when `missing_components` is non-empty: renders them into `next/app/(portinari)/<slug>/MISSING-COMPONENTS.md`, git-tracked, unlike launchpad's ignored `docs/`) → `build` (ds_builder, page from existing components only) → `verify_i`/`fix_i` → `strapi_ready` (code: polls until Strapi has reloaded and `/mcp` lists `write_<slug>`) → `content` (content_editor) → `review_i`/`revise_i` → `qa` (ds_qa: opens the `/api/preview?secret=…&status=draft&url=/<slug>` route, checks 1440/768/375 widths, the console and each section against the attachments) → `fix_qa` (optional) → `commit_message` → `commit`

**What `build` writes:**
- `strapi/src/api/<slug>/` with:
  - `schema.json`: `kind:"singleType"`, `draftAndPublish:true`, i18n, `seo`, and a `dynamic_zone` limited to `portinari-sections.*`
  - controllers, routes and services
  - a `<slug>-populate.ts` middleware
- the public `find` permission, through the bootstrap described in the landing playbook
- the preview mapping in `config/admin.ts`
- `next/app/(portinari)/<slug>/page.tsx`, which uses `fetchSingleType('<slug>')` (with draft mode) and `SectionZone`

The content is written into the Strapi DB and isn't in git. The commit holds the code, and the run's summary gives the draft's `documentId`.

**Missing components.** The reviewer checks that no section stands in for a missing component, and QA compares the page with the attachments, accepting gaps only where `MISSING-COMPONENTS.md` lists them. The commit includes `MISSING-COMPONENTS.md`, and the run's final message ends with a list of the missing components and that file's path.

## Stage 3: what was built (launchpad `5a8d7f6`, branch `feat/factory-design-system`)

Differences from the design above, which stages 4 and 7 follow:

- **No populate middleware per landing.** Each registry entry carries its section's `populate`; a landing page sends `populate: { dynamic_zone: sectionsPopulate() }` itself.
- **Landings are marked, not wired by hand.** A single type with `pluginOptions.portinari.landing: true` gets public `find` at Strapi boot and the admin preview at `/<slug>` (`strapi/src/portinari-landings.ts`). The Next route adds its slug to `next/lib/portinari/routes.ts` (`PORTINARI_PATHS`), which `proxy.ts` lets through without a locale.
- **Section files:** `<name>.tsx` (plain props), `<name>.adapter.ts` (Strapi shape, populate, `FromStrapi`), `<name>.md`, `<name>.demo.tsx`, a `registry.tsx` entry, and entries in `catalog.ts` and `catalog-demos.ts`. `cta-band` is the reference.
- **The catalog** (`next/components/portinari/catalog.ts`) lists every component; the six `/lancamentos` sections are marked `pageOnly` (adopt candidates for stage 6). The doc renderer is `catalog-markdown.tsx`, because the root `.gitignore` ignores every folder named `docs`.
- **MCP tools** for `api::<slug>.<slug>` are `get_<slug>`, `write_<slug>`, `publish_<slug>`, `unpublish_<slug>`, `discard_<slug>_draft`. Without a token `/mcp` answers 401.
- **lint-staged** now runs Prettier on staged files only; the old hook ran `prettier .` on the whole repo and the removed `next lint`, so factory commits in launchpad would have failed.
- Checked end to end with a temporary single type (since removed): public `find` granted at boot, published view 404, draft view through `/api/preview` rendering the section with clean URLs, and an entry without an image skipped. Draft mode puts stega markers in `<title>`; the landing template strips them.

## Stage 4: what was built

- **Roster** `configs/sssf.design-system.config.yaml`, listed as the "Design system" preset. It staffs only the ds ADWs, so it is not expected to validate for the older ones.
  - `data_dir: .factory/runtime`: runs keep their scratch space, while `.factory/` (playbooks, check scripts) stays protected from every role.
  - The quality commands are the three from stage 3.
  - `content_editor` gets the `strapi` http MCP server with `Bearer ${LAUNCHPAD_STRAPI_TOKEN}`; `ds_qa` gets `@playwright/mcp@0.0.86` headless.
  - The hub does not read `.env.local`: the token goes in the `av:0.8` pane's shell (documented in `docs/00-visao-geral/como-rodar.md`).
- **agy effort.** agy has no effort option; it lists one model id per effort. `modelChange` now picks the wanted effort's sibling of the matched id (`neon` + high → `…-high`; xhigh and max ask for high).
- **The builder's model is `gemini-4-neon-high` ("Gemini 4 Neon (High)")**, confirmed with `agy models` and live through the agy hub: it is agy's default, and asking for neon at medium, xhigh or high switches the session to `-medium`, `-xhigh` and `-high`. agy also offers Gemini 4 Carbon and Hydrogen, the Orchestrator models, and Claude Opus/Sonnet 5.5. Effort variants now include `xhigh`.
- **Prompts** for the six roles in `prompts/<role>/`. Roles that serve both ADWs read `{{workflow}}` (`component` or `landing`); QA reads `{{urls}}`. Agent calls take extra prompt values through `ph.call({ vars })`, which never replace the standard ones.
- **Outputs** in `data-types.ts`: `ComponentPlanOutput`, `LandingPlanOutput` (with `MissingComponent`), `ContentOutput`, `QaOutput`, `CommitMessageOutput`.
- **Gates** in `design-system-gates.ts`: `reuseConsidered`, `componentDocumented(slug)`, `sectionsRegistered`, `missingDocumented(slug, missing)`, `draftOnly`, `qaConsistent`.
- **For stage 7.** Strapi rewrites `strapi/types/generated/*.d.ts` when it reloads after the builder adds a single type. If that lands during a read-only role's phase, the permission check would see it as that role's write and roll it back. `strapi_ready` must wait for the reload (and the regenerated types) before the next agent starts, and the commit must include those files.

## Stage 5: what was built

- **`ds_component`** (`adws/ds-component.ts`): request → preflight → plan → build → verify/fix ×3 → review/revise ×2 → reverify (after a revision) → qa_1 → fix_qa → verify_qa → qa_2 → commit_message → commit.
  - Only work that passed the checks, the review and the browser check is committed, once, under the committer's message. Anything else ends not accepted, with the work left uncommitted.
  - The plan is gated by `reuseConsidered`; every builder turn by `componentDocumented(<slug>)`, so a missing doc, demo or catalog entry goes back to the builder in the same phase.
  - QA opens `<next>/design-system/<slug>`.
- **An ADW can name its roster** (`AdwSpec.roster`). When the chosen roster lacks the ADW's agents, the run uses that roster and says so in the chat. This is what lets a kanban card (which always sends `--config`) or a session on the default roster run `ds_component`.
- **Dev servers** (`dev-servers.ts`, `env.site`). Preflight stops the run before any agent when the site (`LAUNCHPAD_NEXT_URL`, default `:3000`) doesn't answer; Strapi isn't required for a component. Before every check run, `settle()` waits for `strapi/types/generated/` to stop changing (and Strapi to answer). The files it regenerated become the run's own and are committed with the work, except those that were already dirty before the run.
- The committer is given exactly the files the commit will hold.
- Kanban: `ds_component` is in `KANBAN_ADW_IDS`, and the chooser has a rule for it.

## Stage 6: first real run (3c3d4c05, Manifesto adopt)

Failed at `revise_1` after 41 minutes; nothing committed. The work it built passed the checks and 13 of 14 review requirements.

- **Earlier attempts** never reached an agent: the preflight gave a cold `next dev` 5 s on `/` (fixed: `/design-system`, up to 3 min, "down" vs "slow"), and the agy builder waited 5+ min for the REA MCP server (REA disabled in agy's global config, user's choice).
- **The gate and the schema check only matched quoted catalog-demos keys.** Prettier writes `manifesto:` unquoted. Fixed in both (factory `9fd22e6`, launchpad `df9bd7f`).
- **The plan asked for a change no agent may make.** The planner foresaw the quoting problem and planned to fix `.factory/check-strapi-schemas.mjs`; the builder put it back and used `// prettier-ignore`; the reviewer blocked on that; the builder then edited the protected script, which was rolled back and stopped the run. The ds prompts now say `.factory/` is off-limits (except the run's handoff folder), and that a finding needing a change there is a note for the engineer, never blocking.

## Stage 8: first landing run (163204d1, /mater): failed at `content`

- **These phases passed:** plan, `document_missing`, build, `verify_1`, `review_1` (approved) and `strapi_ready` (`/api/mater` answered 404).
- **Then `content` failed.** The editor's Strapi MCP tools had no `write_mater`, `get_mater` or upload tools.
- **Cause.** Strapi's MCP accepts only admin-kind tokens, and an admin token holds a fixed list of `admin::permission` rows, linked through `admin_permissions_api_token_lnk`. The factory's token is #6 `FACTORY`. Its 65 permissions cover only the types that existed when it was made, and include no upload permission. Every landing is a new single type, so a token configured by hand never covers the next landing.
- **Decision (user).** Grant the permissions at Strapi boot, in launchpad's `strapi/src/portinari-landings.ts`, next to `grantPublicLandingAccess`.
- **Next steps:**
  1. **Launchpad:** for the factory's admin token (found by name, e.g. env `PORTINARI_FACTORY_TOKEN_NAME`, default `FACTORY`), make sure every landing uid has these permissions:
     - `plugin::content-manager.explorer.read`, `.create` and `.update`, with `properties.fields` from `strapi.admin.services['content-type'].getNestedFields(contentType, { components: strapi.components })`;
     - `plugin::upload.read` and `plugin::upload.assets.create`.

     Create them through `strapi.admin.services.permission.createMany`, with `apiToken: <id>` and `role: null`, and do it idempotently. Grant no `publish`, so Strapi itself keeps the content a draft. Commit this on `feat/factory-design-system`.
  2. **Restart Strapi,** then check that MCP `tools/list` with the token shows `write_<slug>` and the upload tools.
  3. **Stash the failed run's files in launchpad** and record the hash: `strapi/src/api/mater/`, `next/app/(portinari)/mater/`, `specs/163204d1_mater.md`, the `next/lib/portinari/routes.ts` hunk and `strapi/types/generated/contentTypes.d.ts`. Leave the user's own files: `AGENTS.md`, `next.config.mjs`, `proxy.ts`, `scripts/dev.mts`, `.nvmrc`, and `strapi/1. Adopt…TXT`.
  4. **Rerun** with `demo/.ds-run4.tmp.ts`, which holds the landing prompt, using `setsid nohup`.

### Stage 8: the fix (done)

- **Launchpad `e5f4d93`.** `grantFactoryTokenLandingAccess` runs at boot, next to the public grant. It gives the token named `STRAPI_FACTORY_TOKEN_NAME` (default `FACTORY`) read, create and update on every landing, with the fields from `getNestedFields`, plus `plugin::upload.read` and `plugin::upload.assets.create`/`.update`. It grants no publish.
- **Uploads.** Strapi's MCP has no upload tool; its `media_*` tools only list, edit, move and delete. The 33 images in `next/public/portinari/img/` were uploaded once through REST `/api/upload`, captioned `portinari/<folder>`. The playbook and the content editor's prompt now say to use library images only and to report a missing one, never substitute it.
- **The token.** The roster now reads `LAUNCHPAD_STRAPI_ADMIN_TOKEN`, the admin token, from use-acp's `.env.local`, which the hub loads through `--env-file-if-exists`, so it survives a reboot. `LAUNCHPAD_STRAPI_TOKEN` stays the content-API token.
- **The failed run's files** are in launchpad's stash. The hash is in `~/.cache/use-acp/dropped-stashes.txt`.

## Stage 7: what was built

- **The `ds_landing` ADW** (`adws/ds-landing.ts`) runs these phases:
  - `request` and `preflight` (the site and Strapi must both answer);
  - `plan` (ds_planner, gated by `sectionsRegistered`);
  - `document_missing` (code, only when the plan lists missing components);
  - `build` (ds_builder, gated by `landingBuilt` and, when components are missing, `missingDocumented`);
  - `verify_i`/`fix_i`, then `review_i`/`revise_i`, then `reverify`;
  - `strapi_ready`, then `content` (content_editor, gated by `draftOnly` and `contentFor`);
  - `qa_1`, then on failure `fix_qa`, `verify_qa`, `strapi_ready_qa`, `content_qa` and `qa_2`;
  - `commit_message` and `commit`.
- **Review comes before the content, not after it as the design had it.** A revision can change the single type's schema, so writing the draft once, against the reviewed schema, saves a second content pass. The reviewer judges the code; QA judges the content in the draft preview.
- **The factory writes `MISSING-COMPONENTS.md`.** `missing-components.ts` renders it from the plan, in the playbook's format, each entry ready to paste as a `ds_component` request. The builder is told to leave it as it is. The run's chat ends with a note that names the missing components and that file, whether the run was accepted or not. That note is `AdwResult.note`, which `index.ts` says after the closing line.
- **`strapi_ready` waits for the new single type.** It waits for the generated types to settle, then for Strapi to serve the new type: `DevServers.strapiServes("/api/<slug>")` waits until it answers 200 or 404, never 403. A type that is never served stops the run as "needs you".
- **QA opens the draft through `/api/preview`.** It reads `PREVIEW_SECRET` from `next/.env` itself, so the secret never appears in a prompt or a trace. A gap that `MISSING-COMPONENTS.md` lists is not a QA problem; a stand-in for one is blocking.
- **When QA fails,** the builder fixes the code and the checks run again. Strapi is waited for again, and the content editor corrects the draft from QA's report.
- **New gates:**
  - `landingBuilt(slug, sections)`: a singleType with draftAndPublish, whose dynamic zone allows every planned section, plus the page route and the `PORTINARI_PATHS` entry;
  - `contentFor(slug)`: the content step wrote this page's single type.
- **Shared with `ds_component`:** `dsSteps`, `checksWithFixes` and `reviewWithRevisions`. Kanban knows `ds_landing`, and the chooser has a rule for it.
- **Before stage 8:** the content editor's Strapi MCP needs `LAUNCHPAD_STRAPI_TOKEN` in the factory hub's environment, and the hub restarted. Without it the run stops before it starts, and says so.

## Stage 6b: the rerun that died at the commit message (a3b6dfd5)

These phases all passed: request, preflight, plan, build, `verify_1`, `review_1` (approved in the first round) and `qa_1` (browser). After 18 minutes the run reached `commit_message`. Five minutes later (13:47Z) the factory process was gone; the backend's record reads "the factory process stopped reporting". Nothing was committed: 2.97M tokens, $2.83.

- **Cause: the run hung off a client inside a Claude Code session.** The run was started by a client script running as a background task of an agent session. When that session ended, the script was killed and its socket closed. The hub keeps one factory process per socket and kills it on close, so the run ended with it. No factory code failed.
- **Risk it exposed: the committer.** The committer (OpenCode) was still starting after 3 minutes: the `models.dev` fetch timed out, and each config file took about 30 s to load. Later OpenCode sessions got "resource pressure" errors from omniroute. `commit_message` has no timeout and no fallback, so a committer that hangs would hold a run at that step forever, with all the verified work done.
- **Aftermath.** The lock kept a dead pid; `acquire()` takes such a lock over. The run's uncommitted files were reverted to HEAD after a reboot, outside the factory, so the work has to be redone.

Stages, one commit each, stopping at every checkpoint:

| # | Stage | Checkpoint |
|---|---|---|
| A | This section | read |
| B | The design-system roster's committer moves to agy on its cheapest model (Gemini 4 Hydrogen Low); OpenCode is out of this roster. Agent calls can set `timeoutMs`; on timeout the call cancels the member and throws `AgentTimeoutError`. `commit_message` gives the committer 5 minutes; if it fails or times out, the run falls back to `sssf(<run>): <summary>` and commits. A cancel, an abort and a permission breach still end the run. | `pnpm test`, `typecheck`, `lint:ci` green; diff reviewed |
| C | Preflight. The driver now runs in its own session (`setsid nohup …`), logging to `~/.cache/use-acp/`, so it no longer depends on the agent session that starts it. | preflight report; nothing launched before a go |
| D | Rerun of prompt 1 | ✅ accepted; launchpad commit holds only the run's files; `/design-system/manifesto` is 200 and `/lancamentos` unchanged |

## Verification
- **Unit and integration.** Scripted-member runs in `adws.test.ts` for every path, using `test-support.ts` (`makeRun`, `scriptedMember`, `initRepo`). Also config, gate, catalog and contract tests, a test that `AcpMember` defaults to no MCP servers, and an attachment test.
- **Safe preview.** For demo UI checks (stage 2): run my own stack on spare ports with hubs blocked, as recorded in memory. Never open :5173 or :3010.
- **End to end (stages 6 and 8, with you).** Start launchpad with `yarn dev`, put the Strapi token in the hub env, and restart the :3009 pane. Then run `/ds_component …` and `/ds_landing …` with a screenshot in the chat, pointed at the launchpad folder. Check:
  - the trace in `#/factory`: each phase's engine, model and effort
  - the commits in the launchpad branch
  - `/design-system`
  - the Strapi admin: the entry shows Draft, never Published
  - the preview URL
  - a landing that needs a missing component is still built without it, and the run's final message names the missing components and `MISSING-COMPONENTS.md`

## Risks to confirm in early stages
- **Claude Code over ACP and http MCP servers.** It must accept an http MCP server with headers; confirm in stage 1. If not, use a stdio `mcp-remote` bridge.
- **The agy neon id.** `agy models` timed out during planning; confirm the id in stage 4.
- **The Strapi MCP tool list after a reload.** The tool list must refresh after Strapi reloads for a new single type (`syncMcpSessionCapabilities`). If it doesn't, `content` opens a new session after `strapi_ready`.
