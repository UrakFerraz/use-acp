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
| 1 | Shared `LandingPage` component, page error fixed (launchpad) | |
| 2 | QA catches console errors (factory) | |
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

## Baseline (plan phase)

| Run | Duration | Cost | Tool calls | plan.md |
|---|---|---|---|---|
| `01b8cc0f` | 5:47 | $2.08 | 32 | 32.5 KB |
| `57fb8dd1` | 5:21 | $2.18 | 31 | 23.9 KB |
