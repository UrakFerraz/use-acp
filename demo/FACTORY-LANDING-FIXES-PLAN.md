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
| 0 | Clean up the two runs (launchpad) | |
| 1 | Shared `LandingPage` component, page error fixed (launchpad) | |
| 2 | QA catches console errors (factory) | |
| 3 | Planner verdicts: `unclear`, `needs_adoption`, `replaces` (factory) | |
| 4 | Fast plan stage: code-built brief, Opus medium, spec copied by code | |
| 5 | Replay the two requests and a control, then measure | |
| 6 | Close-out, push to `fork` | |

## Baseline (plan phase)

| Run | Duration | Cost | Tool calls | plan.md |
|---|---|---|---|---|
| `01b8cc0f` | 5:47 | $2.08 | 32 | 32.5 KB |
| `57fb8dd1` | 5:21 | $2.18 | 31 | 23.9 KB |
