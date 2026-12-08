# Adopt the 5 page-only sections as Strapi dynamic-zone components

> Superseded on 2026-12-07 by `DS-GREAT-LANDINGS-PLAN.md`: a landing run now adopts the page-only sections it needs itself.

Staged plan, branch `feat/ds-adopt-sections`. Full detail: `~/.claude/plans/nested-weaving-kite-of-5c3aa755-0709-432b-afed-31f50a80e2b3.md`.

Each stage is one `ds_component` run in adopt mode through the self-healing loop, against launchpad (local commits only, never pushed). I stop at each checkpoint.

| # | Stage | Status |
|---|---|---|
| 0 | Prep: shared runtime is off-limits (prompts + playbook) | done |
| 1 | AmbientsGallery | |
| 2 | Hero | |
| 3 | Comparison | |
| 4 | LaunchesGrid | |
| 5 | CollectionSection | |
| 6 | Close-out: results here, push to `fork` | |

## Stage 0 (2026-12-07)

- **Why:** the Mater run's QA could not see sections that reveal on scroll, so its fix round rewrote `motion/motion-runtime.tsx` for every page (reverted in launchpad `3fa8b20`).
- **Rule added** to `ds_builder/system.md`, `ds_qa/system.md` (scroll a screen at a time; a hidden section is a finding, not a motion fix) and launchpad's `.factory/playbooks/design-system.md` (launchpad commit, local).
- **Baseline:** `/lancamentos` headings saved to `~/.cache/use-acp/lancamentos-before.txt` (13 headings), to compare after each run.
