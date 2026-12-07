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
| 3 | Planner verdicts: `unclear`, `needs_adoption`, `replaces` (factory) | |
| 4 | Fast plan stage: code-built brief, Opus medium, spec copied by code | |
| 5 | Replay the two requests and a control, then measure | |
| 6 | Close-out, push to `fork` | |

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

## Baseline (plan phase)

| Run | Duration | Cost | Tool calls | plan.md |
|---|---|---|---|---|
| `01b8cc0f` | 5:47 | $2.08 | 32 | 32.5 KB |
| `57fb8dd1` | 5:21 | $2.18 | 31 | 23.9 KB |
