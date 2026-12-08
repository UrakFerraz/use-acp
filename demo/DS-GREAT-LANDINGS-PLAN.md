# Great landings: per-project design guide, in-run sections, Swiper

Staged plan, branch `feat/ds-great-landings`. Full detail: `~/.claude/plans/the-design-system-landing-stateless-cray-of-614a2dee-5ffb-4627-aff1-062594568f31.md`.

`ds_landing` makes poor pages: the planner may use only the three sections in launchpad's `registry.tsx` (manifesto, stats-band, cta-band). The latest run, `campanha-verao` (launchpad `94adacd`), used exactly those three: no hero, no imagery, no carousel. Launchpad's `DESIGN/` guide never reaches the agents beyond a pointer in a playbook.

Decided (2026-12-07):

- The landing run designs the page from the project's own design guide, and builds or adopts missing sections in the same run, as real Strapi sections.
- Every project ships its own guide. The factory reads it through a generic contract: `design.guide` in the roster, `DESIGN/DESIGN.md` by default.
- `ds_builder` moves to Claude Opus at xhigh.
- Carousels use Swiper, through a new `SwiperCarousel` primitive styled by the project's tokens. The old scroll-snap `Carousel` stays. The Swiper MCP (`https://swiperjs.com/mcp`) serves Swiper's docs to the Claude roles.

Launchpad commits stay local. `DS-ADOPT-SECTIONS-PLAN.md` is superseded: adoption now happens inside landing runs.

| # | Stage | Status |
|---|---|---|
| 0 | Swiper MCP and library | done |
| 1 | `SwiperCarousel` primitive (launchpad) | |
| 2 | Design-guide contract and launchpad's `DESIGN/DESIGN.md` | |
| 3 | The landing plan becomes a page design | |
| 4 | Sections built in-run; builder on Opus xhigh | |
| 5 | Design QA against the guide | |
| 6 | Replay, measure, close-out | |

## Stage 0 (2026-12-07)

- **Swiper MCP:**
  - Added as `swiper` (http, `https://swiperjs.com/mcp`, no auth) to use-acp's `.mcp.json` and to launchpad's git-ignored `.mcp.json`.
  - `claude mcp list` shows it pending approval: approve it once in an interactive `claude` session.
  - `tools/list` against the endpoint answers with `search-api`, `get-option`, `get-method`, `get-event`, `get-module-options`, `list-demos`, `get-demo` and `get-premium-recommendations`.
- **Roster:** `ds_planner` and `ds_reviewer` get the `swiper` MCP. `ds_builder` gets it in stage 4, when it moves from agy, which ignores MCP servers, to Claude. Asserted in `config.test.ts`.
- **Library:** launchpad `next/` gets `swiper@^14.5.0` (`yarn add swiper`). The lockfile diff is that one entry. `tsc -p next` passes.
