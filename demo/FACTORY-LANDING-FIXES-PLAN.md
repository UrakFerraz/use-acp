# Factory landing fixes: page errors, consistent pages, adopt-first, a fast plan stage

Staged plan, branch `feat/factory-landing-fixes`. Full detail: `~/.claude/plans/expressive-wibbling-curry-of-4788e45f-62c4-49fd-91dd-f8fb03429f29.md`.

The last two `ds_landing` runs against launchpad (`01b8cc0f`, `57fb8dd1`) passed every gate and still shipped bad pages:

- Every Strapi landing logged a Next.js error ("uncached data during prerendering"). QA never saw it, because it only opened the draft preview.
- `/lancamentos-2026` had 2 of the 9 sections of `/lancamentos`.
- `/argilas` was invented from a request that named no page.
- Each page improvised its h1 and had no header or footer.

The plan stage alone took about 5.5 min and about $2.1 (Opus xhigh, 31 tool calls).

Launchpad commits stay local. `DS-ADOPT-SECTIONS` stages 1–5 resume after this.

| # | Stage | Status |
|---|---|---|
| 0 | Clean up the two runs (launchpad) | done |
| 1 | Shared `LandingPage` component, page error fixed (launchpad) | done |
| 2 | QA catches console errors (factory) | done |
| 3 | Planner verdicts: `unclear`, `needs_adoption`, `replaces` (factory) | done |
| 4 | Fast plan stage: code-built brief, Opus medium, spec copied by code | done |
| 5 | Replay the two requests and a control, then measure | done |
| 6 | Close-out, push to `fork` | done |

## Stage 0 (2026-12-07)

- Launchpad, local commits:
  - `3fa0a72` reverts `/argilas`.
  - `17f0429` reverts `/lancamentos-2026`.
  - `48069a4` re-applies the adapter fix that strips draft stega markers from enum fields (pillar accent, link variant, stats-band tone). It is a real bug fix, kept from the lancamentos-2026 run.
- Strapi: the FACTORY admin token cannot delete entries (403). That is fine, because removing the two single types made Strapi drop their tables on reload; `data.db` has no `argilas` or `lancamentos_2026` table left.
- Checks:
  - `/api/argilas` and `/api/lancamentos-2026` return 404.
  - `check-strapi-schemas` passes (39 components, 13 content types), and so does `check-format`.
  - `/lancamentos` and `/mater` return 200.
  - `/argilas` redirects to `/en/argilas`, like any non-Portinari path.
  - `/lancamentos-2026` serves the not-found page with a 200 status until the Next dev server restarts (the proxy still has the old `PORTINARI_PATHS` loaded).
- Incident: a `git reset --hard` in launchpad discarded the user's uncommitted edits to `AGENTS.md`, `next/next.config.mjs`, `next/proxy.ts` and `scripts/dev.mts`. All four were restored from Claude Code's file-history snapshots and the session transcripts (`ded60a61`, `e88dd591`), and they match the snapshots byte for byte. From now on, launchpad work uses only `git revert` and `git commit`, never `reset`.

## Stage 1 (2026-12-07)

- Launchpad `33107e7` (local):
  - `next/components/portinari/sections/landing-page.tsx` exports `LandingPage` and `landingMetadata`. It owns the whole page: the site header and footer, the visually hidden `Heading` h1 from the entry's title, the zone and `MotionRuntime`.
  - `<main>` gets `pt-header` so the first section clears the fixed header.
  - The chrome's links and brand lines come from the campaign data `/lancamentos` already uses, with no `#anchor` links.
  - The component is not exported from `sections/index.ts`, because it is server-only.
- **The page error was a missing opt-in.** Under Cache Components, a landing that reads Strapi per request (the uncached dev path in `lib/strapi/client.ts`) and answers 404 until published has to say it may block: `export const instant = false`. That follows Next 16.3's own guide (`migrating-to-cache-components.md`), and a route that can prerender still ships a static shell. Suspense alone would not do: a `notFound()` inside a streamed boundary answers 200.
- `/mater`'s page.tsx went from 59 lines to 15. The landing playbook template is now that file, and the playbook says the published view's console must be clean and that QA opens both views.
- Check:
  - Playwright on `/mater`, published and draft, at 375, 768 and 1440 px: 0 console errors, one h1, header and footer present, no horizontal overflow.
  - Its h2s (Origem, Natureza, Lapidação, A arte em detalhes) are the same as before.
  - `tsc`, `check-format` and `check-strapi-schemas` pass.
- The factory's `landingBuilt` gate only checks that page.tsx exists. Stage 2 makes it check that the page uses `<LandingPage>` and `instant = false`.

## Stage 2 (2026-12-07)

- **`consoleClean` gate** (`design-system-gates.ts`) on QA in both `ds_landing` and `ds_component`:
  - It reads the Playwright MCP's `console-<start>.log` files under `.factory/runtime/playwright/`. Each line's ms offset plus the file's start time gives an absolute time, so only errors logged since the QA phase began count, even in a log that spans phases.
  - A pass with any `[ERROR]` line, or an uncaught page error (a line with no level), is refused, and QA has to report the error with `passed: false`. From there the existing fix round takes it, so there is no QA retry loop.
  - Left out:
    - the published view's own 404 for a landing that is still a draft (`allow404`);
    - two pieces of Next dev noise that appear on every not-found page: React's "Encountered a script tag" warning about the layout's motion bootstrap, and the dev performance track's "negative time stamp".
- **`landingBuilt`** now also requires the page to render `<LandingPage>` and to export `instant = false`.
- **QA instructions:**
  - `ds_landing` tells QA to open the published view too: "a console error there is not [expected], and the draft view never shows it".
  - `ds_qa/system.md` says to read the console on every URL; any error or Next dev-overlay "issue" is blocking.
- **Against real logs:**
  - This session's browser logs: the gate flags the prerender errors on `/lancamentos-2026`, `/mater` and `/argilas`, the ones QA missed.
  - The factory runs' own QA logs: 0, since they only ever had the draft view.
- **Tests:** 4 for `consoleClean`, 1 for the stricter page check, and 2 in `ds-landing.test.ts` (QA's false pass is refused and the fix round runs; QA is told about the published view's console). The factory suite passes (428).
  - In the full repo suite, the two catalog-conformance tests and three others hit vitest's 5 s timeout when everything runs in parallel. They take about 1.8 s alone, both before and after this stage.
  - The two `.claude/skills/*` suites (the user's untracked folders) and an OpenCode session-database test also fail. All of these are outside this work.
- Noticed, outside scope: `/design-system/<unknown slug>` logs "runtime data during prerendering". Real slugs are clean.

## Stage 3 (2026-12-07)

- **Plan output** (`data-types.ts`):
  - `LandingPlanOutput` gets `verdict` (`build` | `needs_adoption` | `unclear`, default `build`), `question` and `replaces`.
  - `slug` and `title` are now optional, because an `unclear` plan has neither.
  - `MissingComponent` gets `adopt_from`.
- **New `verdict` code phase**, right after `plan` (also added to the ADW catalog):
  - `unclear` throws `BlockedError` with the planner's question.
  - It throws `BlockedError` when `needs_adoption`, **or** whenever `adoptionsNeeded()` finds page-only sections from the catalog: the planner's `adopt_from`, the first word of `closest_existing`, and every page-only section under a route the plan `replaces`. The message lists one `/ds_component Adopt the page-only section …` request per section.
  - Nothing is built, and spec copies the planner left in `specs/` are removed.
  - Genuinely new missing components still build a partial page with MISSING-COMPONENTS.md, as before.
- **Gates:**
  - `catalogItems()` reads `catalog.ts` as text, resolving its `${CONST}` prefixes.
  - The new `landingTarget` gate checks the plan's target:
    - a `build` needs a slug and a title;
    - the slug must not be another single type's;
    - an existing route is only allowed through `replaces`, with the same slug, and the gate's message points the planner at `replaces`;
    - an `unclear` plan needs a question.
  - `sectionsRegistered` only demands sections for a `build`.
- **On the real launchpad catalog:**
  - `adoptionsNeeded({ replaces: "lancamentos" })` lists exactly the 5 page-only sections.
  - The `01b8cc0f` run's real `closest_existing` ("lancamentos-hero (pageOnly; adopt it)…") resolves to `lancamentos-hero`.
- **Prompts:**
  - `ds_planner/user.md` defines the three verdicts, each with the example of one of the two bad runs: "make every content page use…" is `unclear`, and "convert /lancamentos" is `needs_adoption` while its sections are page-only. It also says to never duplicate an existing landing.
  - `ds_builder/user.md` covers `replaces`.
- **Launchpad `bc87fcf`:** the playbook gets "Converting an existing page": keep the route, adopt first, then replace page.tsx, and the content editor carries the old copy over as a draft.
- **Deviation from the plan:** the duplicate-*title* check isn't in code, because titles live in Strapi's data, not in the repo. The planner prompt forbids duplicates, and Stage 4's brief lists every existing landing with its title.
- **Tests:**
  - 6 verdict scenarios in `ds-landing.test.ts`:
    - unclear stops, with its question and no spec left;
    - unclear without a question goes back to the planner;
    - `build` over a page-only section stops;
    - a conversion stops until its sections are adopted;
    - `needs_adoption` with nothing page-only says so;
    - a taken route points at `replaces`.
  - 8 gate tests for the catalog, adoptions and `landingTarget`.
  - The conformance test now gives each scenario a fresh repo, since a committed slug is correctly refused by the next scenario.
  - Factory suite: 442 passed.
- **Note for the later conversion of `/lancamentos`:** the converted page answers 404 until someone publishes its Strapi entry, so publishing is the requester's step.

## Stage 4 (2026-12-07)

- **`planning:` config section** (`config.ts`, optional): `brief` (argv), `format` (argv; the spec's path is appended) and `timeout_seconds`. Only the design-system roster sets it.
- **`planning.ts`**, with two code phases. `quality.ts` now exports its command runner as `runArgv`, and both phases reuse it.
  - **`brief`**, before `plan`:
    - It runs the workspace's script with `FACTORY_REQUEST` and `FACTORY_WORKFLOW`, writes stdout to `<context_handoff>/brief.md`, and hands the path to the planner as `{{brief_path}}`.
    - A failing or empty brief is logged and skipped: the planner is told to explore, and the run goes on.
  - **`spec`**, after `plan` (after `verdict` for landings, so a stopped run leaves no spec):
    - It copies `plan.md` to `specs/<adw_id>_<slug>.md` (`_v2`, `_v3`… when taken), runs `format` on it, and records it for the run's commit.
    - The planner no longer copies, lists `specs/` or runs prettier, and its `writes:` is now `[]`.
- **Both design-system ADWs and their catalog plans** get the `brief` and `spec` phases. `brief` is a certain phase, since both ADWs always run on the design-system roster.
- **Roster** (`sssf.design-system.config.yaml`): `ds_planner` goes from `thinking: xhigh` to **`medium`**. `planning.brief` is `node .factory/planning-brief.mjs`, and `planning.format` is `node_modules/.bin/prettier --write`.
- **Planner prompts:**
  - Start from the brief and open other files only for what it lacks.
  - Keep plan.md to about 8 KB, with no restated playbook rules or boilerplate.
  - Write section content field by field, under the Strapi field names.
  - Write only plan.md.
- **Launchpad `2ee78ff`: `.factory/planning-brief.mjs`.** It is read-only (it reads the repo and GETs from Strapi) and is allowed through `.factory/.gitignore`. The brief contains:
  - both playbooks, inline;
  - each registered section's doc and Strapi fields, plus the shared `portinari.*` components;
  - the full catalog as a table (with `pageOnly`);
  - the pages table, and each landing's title, published state and sections;
  - for a route the request names, its components in order and its page-only sections;
  - for a catalog slug the request names, its source and doc paths;
  - the Portinari media library (id, name, size, by folder);
  - the specs already taken.
- **Measured on the three requests:** 0.35 s, 38.8–39.7 KB. With Strapi unreachable it still prints everything except titles and media.
- **Tests:**
  - The brief reaches the planner, with the request and workflow in its environment.
  - A failing brief is skipped, and the run is still accepted.
  - The spec is copied by code and named `_v2` next to an older one.
  - The `planning` config parses and is only set on the design-system roster.
  - The prompt-rendering test fills `brief_path`.
  - Factory suite: 446 passed.

## Stage 5: replay against launchpad (2026-12-07)

The factory hub (pane `av:0.10`) was restarted on this branch. Requests were sent through an untracked ACP driver, `demo/.ds-run.tmp.ts`.

| Run | Request | Result | Plan time | Plan cost | Plan tool calls | plan.md |
|---|---|---|---|---|---|---|
| `de8ca70c` | "convert `lancamentos`…" (the `01b8cc0f` request) | ⚠ `needs_adoption`: the five `/ds_component Adopt…` lines, `replaces: lancamentos`; nothing written | 0:59 | $0.59 | 6 | 6.7 KB |
| `3721cd4a` | "ensure that all content page…" (the `57fb8dd1` request) | ⚠ `unclear`: "convert /lancamentos (adopt its 5 sections first), or a new landing: what topic?"; nothing written | 0:28 | $0.31 | 3 | 2.2 KB |
| `e6f380fd` | control: `dia-dos-pais` from the registered sections | ⏹ cancelled at `fix_qa` (see below) | 1:13 | $0.79 | 11 | 6.0 KB |
| `f4633679` | the same control, rerun | ✅ 14 stages, **7:51, $2.68** for the whole run (`/mater`'s run was 18:24, $5.28); launchpad `94adacd` | 1:20 | $0.78 | 10 | 7.5 KB |

- **Plan stage:**
  - **5–10× faster and 3–7× cheaper.** Run time went from 5:21–5:47 to 0:28–1:20, and cost from $2.08–2.18 to $0.31–0.79.
  - **A plan that builds a page lands just over the targets** ($0.78 against ≤$0.6, 10 calls against ≤8). The extra calls read the brand voice (`DESIGN/docs/posicionamento-marca.md`, `DESIGN/PLANO.md`) and `/mater`'s spec for its tone. A brand-voice summary in the brief would remove most of them.
  - **Plan quality held at `medium`.** The adoption plan maps every section, names the Strapi fields for each adoption, and flags the shared product modal as an open question.
- **The control page:**
  - **Built:** `page.tsx` is the 16-line `<LandingPage>` template, with header, footer, one h1, manifesto → stats-band → cta-band, and images from the Portinari library.
  - **Draft view:** 0 console errors at 375, 768 and 1440 px, and no overflow.
  - **Published view:** a 404 while the page is a draft, plus the two dev messages every not-found page logs.
- **Found and fixed during the replay:**
  - **QA blocked on dev-server noise.**
    - **What happened:** on the draft's published 404, Next's dev server logs "Encountered a script tag…" and "Performance.measure … negative time stamp". It does so on every not-found page, `/nao-existe` included. The `consoleClean` gate ignores both, but the QA prompt (Stage 2) said every error blocks.
    - **Effect:** in `e6f380fd`, QA failed a correct page. The builder then spent 15 minutes in `fix_qa` editing the shared `landing-page.tsx` and the Portinari `layout.tsx`, and adding two new files. The run was stopped with `POST /guardian/interrupt`, and its files were removed (nothing had been committed).
    - **Fix:** the QA prompt and the published-URL note now name the same three expected errors as the gate.
  - **The "needs you" closing line cut the instructions off.** It showed only the reason's first line, clipped to 140 characters, so the adoption list and half of the question were missing. A blocked run now shows its first line whole, and the lines after it one per line.
- **Follow-ups (not in this branch):**
  - **`fix_qa` can change shared design-system files** for a page's QA finding, and no review runs before `verify_qa`. It should be held to the run's own files, or sent back through review.
  - **A brand-voice excerpt in `planning-brief.mjs`.**

## Stage 6: close-out (2026-12-07)

- **`pnpm typecheck`:** clean.
- **`pnpm lint:ci`:** clean except for `demo/components/app-sidebar.tsx`, which holds the user's uncommitted edit (not part of this branch).
- **`pnpm test`:**
  - **Factory suite:** 446/446.
  - **Whole repo:** 1585 passed. The failures don't come from this branch:
    - two untracked `.claude/skills/*` test files import `claude-code/testing`, which doesn't resolve;
    - under full-suite load, some `examples/langchain-memory` `persistent-saver` tests hit the 5 s timeout, a different set on each run. They pass 5/5 alone, and this branch doesn't touch `examples/`.
- **Pushed** `feat/factory-landing-fixes` to `fork`, with no PR.
- **Launchpad commits stay local:** `3fa0a72`, `17f0429`, `48069a4`, `33107e7`, `bc87fcf`, `2ee78ff`, plus the factory's own `94adacd` (`dia-dos-pais`, a draft in Strapi).
- **Next:** resume `DS-ADOPT-SECTIONS` with the five `/ds_component Adopt…` runs from `de8ca70c`, then send "convert `lancamentos`" again: it should build in place through `replaces`.

## Baseline (plan phase)

| Run | Duration | Cost | Tool calls | plan.md |
|---|---|---|---|---|
| `01b8cc0f` | 5:47 | $2.08 | 32 | 32.5 KB |
| `57fb8dd1` | 5:21 | $2.18 | 31 | 23.9 KB |
