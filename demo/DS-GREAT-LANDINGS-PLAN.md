# Great landings: per-project design guide, in-run sections, Swiper

Staged plan, branch `feat/ds-great-landings`. Full detail: `~/.claude/plans/the-design-system-landing-stateless-cray-of-614a2dee-5ffb-4627-aff1-062594568f31.md`.

`ds_landing` makes poor pages: the planner may use only the three sections in launchpad's `registry.tsx` (manifesto, stats-band, cta-band). The latest run, `dia-dos-pais` (launchpad `94adacd`), used exactly those three: no hero, no imagery, no carousel. Launchpad's `DESIGN/` guide never reaches the agents beyond a pointer in a playbook.

Decided (2026-12-07):

- The landing run designs the page from the project's own design guide, and builds or adopts missing sections in the same run, as real Strapi sections.
- Every project ships its own guide. The factory reads it through a generic contract: `design.guide` in the roster, `DESIGN/DESIGN.md` by default.
- `ds_builder` moves to Claude Opus at xhigh.
- Carousels use Swiper, through a new `SwiperCarousel` primitive styled by the project's tokens. The old scroll-snap `Carousel` stays. The Swiper MCP (`https://swiperjs.com/mcp`) serves Swiper's docs to the Claude roles.

Launchpad commits stay local. `DS-ADOPT-SECTIONS-PLAN.md` is superseded: adoption now happens inside landing runs.

| # | Stage | Status |
|---|---|---|
| 0 | Swiper MCP and library | done |
| 1 | `SwiperCarousel` primitive (launchpad) | done |
| 2 | Design-guide contract and launchpad's `DESIGN/DESIGN.md` | done |
| 3 | The landing plan becomes a page design | done (live dry run moved to stage 4) |
| 4 | Sections built in-run; builder on Opus xhigh | done (live run waits for the hub restart) |
| 5 | Design QA against the guide | done |
| 6 | Replay, measure, close-out | done |

## Stage 0 (2026-12-07)

- **Swiper MCP:**
  - Added as `swiper` (http, `https://swiperjs.com/mcp`, no auth) to use-acp's `.mcp.json` and to launchpad's git-ignored `.mcp.json`.
  - `claude mcp list` shows it pending approval: approve it once in an interactive `claude` session.
  - `tools/list` against the endpoint answers with `search-api`, `get-option`, `get-method`, `get-event`, `get-module-options`, `list-demos`, `get-demo` and `get-premium-recommendations`.
- **Roster:** `ds_planner` and `ds_reviewer` get the `swiper` MCP. `ds_builder` gets it in stage 4, when it moves from agy, which ignores MCP servers, to Claude. Asserted in `config.test.ts`.
- **Library:** launchpad `next/` gets `swiper@^14.5.0` (`yarn add swiper`). The lockfile diff is that one entry. `tsc -p next` passes.

## Stage 1 (2026-12-07)

- **Launchpad `26c6182`** (local): `next/components/portinari/media/swiper-carousel.tsx`, with its doc, demo, barrel export, `catalog.ts` entry (`media`) and `catalog-demos.ts` entry.
  - **Props:** `label`, `slides`, `dots?`, `full?`, `effect?: 'slide' | 'fade'`.
  - **Look:** the DESIGN carousel. Slides are 85% / 48% / 38% of the track, or one per view. Under the track sit the "01 / 04" counter, the 1px progress line, square secondary arrows and optional dots. Speed is 700 ms with `--ease-out`, with no bounce and no autoplay; reduced motion makes every move instant.
  - **Swiper modules:** only A11y and EffectFade. The controls are Portinari's own, not Swiper's navigation or pagination, and the only CSS is `swiper/css` and `swiper/css/effect-fade`. Options were checked against the Swiper MCP (`get-module-options` a11y and keyboard, `get-demo` slides-per-view-auto).
- **Four things the browser showed, and how each was fixed:**
  - **Prerender error:** Swiper's React component calls `new Date()` while it renders. Under Cache Components that is a blocking prerender error, the kind the `consoleClean` gate refuses. Swiper now renders only after hydration (`useSyncExternalStore`). The server and hydration render the same track as still markup, so the slides stay in the HTML.
  - **Keys:** Swiper's React component takes every `on*` prop as a Swiper event, so `onKeyDown` on it never reached the DOM. The handler sits on the wrapper instead. Swiper's Keyboard module stays off because it listens on the whole document, and two carousels on one page would both move.
  - **Stale instance:** in dev, StrictMode renders twice, so `onBeforeInit` kept the instance that was thrown away and the arrows did nothing. The live instance now comes from `onSwiper`.
  - **Counter at the end:** peeking slides stop at the end of the track before the last index. Arrows and keys step by snap (`slideNext`/`slidePrev`), and the counter shows the last slide once the track reaches its end.
- **Checks:**
  - `tsc`, `check-format` and `check-strapi-schemas` pass (39 components, 14 content types).
  - Playwright on `/design-system/swiper-carousel`:
    - Measured at 1440, 768 and 375 px: slides at 38%, 48% and 85% of the track, a gap of 32, 22 and 16 px from `--grid-gap`, and no horizontal overflow.
    - Tested at 1440 px: the arrows, end-of-track counter, dots and keys (← → Home End, which move only the focused carousel) all work, and the fade shows one slide at a time.
    - Tested at 375 px: a mouse drag moves one slide.
    - 0 console errors on any load after the fix.

## Stage 2 (2026-12-07)

- **The contract** (`design-guide.ts`):
  - A roster names its workspace's guide with `design: { guide: <path> }` (default `DESIGN/DESIGN.md`). The design-system roster does, and the other rosters don't.
  - The guide is markdown with YAML frontmatter, which the gates will read:
    - `landing.opens_with`, `landing.closes_with` and `landing.min_sections`;
    - `carousel`: the catalog slug every carousel uses;
    - `reference_routes`: the pages QA compares against.
  - `loadDesignGuide` validates the frontmatter. A missing file or a broken frontmatter is a `DesignGuideError`, and the message says what the file must contain.
- **Preflight** (shared by `ds_component` and `ds_landing`) stops the run with a `BlockedError` before any agent when the guide is missing or broken.
- **Brief:** `writeBrief` appends the whole guide to `brief.md` under `## Design guide (<path>)`, after the workspace's own brief. When the brief script fails, the planner still gets the guide alone.
  - Launchpad's brief goes from about 38 KB to 58 KB.
- **Prompts:** every agent call gets `{{design_guide}}` (the path, or "(none)").
  - The planner, builder, reviewer and QA are told the guide is the source of truth for how pages look.
  - The reviewer has a new required finding: the work follows the guide, and every carousel uses the guide's carousel component.
  - The content editor follows the guide's voice and writing rules, fixing the form of the plan's copy without changing its meaning.
- **Launchpad `DESIGN/DESIGN.md`** (committed locally):
  - Principles; tokens as Tailwind classes; the 7-part landing anatomy from `index.html`, with its surface and image-led rules.
  - Nine section patterns, each with its look, the component behind it and its status (registered, page-only, or not built).
  - Imagery, motion, carousels (`SwiperCarousel` only), voice (copied from the git-ignored brand doc), and a 12-item design QA checklist.
  - Frontmatter: hero first, CTA band last, at least 5 sections, carousel `swiper-carousel`, reference `/lancamentos`.
  - The scrim rule follows the real hero: a flat overlay of 35% at most, or a gradient only behind the text. A flat rule would have failed `/lancamentos` itself.
- **Launchpad playbooks:** `design-system.md` starts from the guide and adds the carousel rule. `landing.md` takes its voice from the guide. The "registered sections only" rule stays until stages 3–4 change the workflow.
- **Tests:**
  - `design-guide.test.ts` (8), covering the rules, a guide without frontmatter, a broken contract, invalid YAML, a missing file and the brief section.
  - `config.test.ts`: only the design-system roster names a guide.
  - `ds-landing.test.ts`:
    - the brief carries the guide;
    - a failed brief still carries it;
    - every role's prompt names it;
    - preflight stops when it is missing.
  - The test workspaces now ship a guide (`TEST_DESIGN_GUIDE`).
  - The factory suite passes (457), and biome is clean.

## Stage 3 (2026-12-07)

- **The plan is a page design** (`LandingSection` in `data-types.ts`):
  - Each section has a `source`: `registered`, `adopt` (with `adopt_from`, a page-only catalog slug) or `new`. It also carries `pattern` (the guide's), `spec` (for adopt and new: props, Strapi fields, primitives, layout), `art_direction` and `uses` (catalog slugs).
  - The page has `design_notes`.
  - `verdict` is `build` or `unclear`: `needs_adoption` is gone, because a run adopts sections itself now.
  - `missing_components` is only for what no run can make, such as an image the media library lacks.
- **Gates on the plan** (`design-system-gates.ts`):
  - `sectionsResolvable` replaces `sectionsRegistered`:
    - every uid is `portinari-sections.<kebab>`;
    - a registered section must be in the registry, and the message says to mark it adopt or new otherwise;
    - adopt and new sections need a spec and a free uid, and may appear only once;
    - `adopt_from` must be a page-only catalog entry, and the message lists the ones there are.
  - `landingAnatomy(rules)` checks the guide's `opens_with`, `closes_with` and `min_sections`. An adopted section counts by its source (`lancamentos-hero` is a hero).
  - `carouselRule(rules)`: a section whose text mentions a carousel, carrossel, slider, slideshow or Swiper, or that uses the old `carousel`, must list the guide's carousel in `uses` and not the old one.
  - `adoptionsNeeded` and `adoptionRequest` are removed: their only use was the old block.
- **`decide()`** stops only on `unclear`.
  - Until stage 4, a plan with adopt or new sections stops there with a `BlockedError` that lists them, so this commit never builds half a page.
  - Stage 4 removes that block.
- **Planner prompt**, landing part rewritten:
  - Design from the guide's anatomy and patterns, with art direction for every section.
  - Resolve each section as registered → adopt → new, with a spec the builder can use without asking.
  - Carousels use the guide's carousel, with its options from the Swiper MCP.
  - The 8 KB cap may be exceeded for section specs.
  - Conversions adopt the page's own page-only sections.
- **`{{design_guide}}`** is now a standard prompt variable (`PromptVars`).
- **Tests:**
  - Gate tests: 5 for `sectionsResolvable`, 4 each for `landingAnatomy` and `carouselRule`.
  - The `ds_landing` scenarios open with a hero and close with the CTA band. New scenarios cover:
    - a plan that adopts or builds sections stopping before the build;
    - an adoption from a section that isn't page-only, sent back to the planner;
    - a plan that breaks the anatomy, sent back;
    - a carousel not built on the guide's carousel, sent back.
  - The factory suite passes (466); biome and the demo typecheck are clean for these files.
- **Not done: a live planner dry run.** The factory process on :3009 (pane `av:0.10`) has run since 19:19, before this branch's changes. A live run needs it restarted, which waits for the user's go-ahead. It moves to stage 4, where a run also builds.

## Stage 4 (2026-12-07)

- **Builder:** `ds_builder` moves from agy (Gemini 4 Neon High) to Claude `opus` at `xhigh`, with the `swiper` MCP. This applies to `ds_component` too, so both design-system ADWs cost more per build. The roster header and the stale preset text in `adw-catalog.ts` (which still said "Opus plans (xhigh)… OpenCode writes commit messages") are updated.
- **`build_sections` phase**, optional and placed after `verdict`, `spec` and `document_missing`, before `build`:
  - When the plan has `adopt` or `new` sections, the builder adopts or builds all of them in one call (`workflow: landing_sections`), following `component.md`.
  - **A change from the plan:** this is one phase for all the sections, not one per section with its own checks. The catalog's planned phases are static names, and the checks, review and repair rounds that follow already cover the sections and the page together.
- **New gate `sectionsWired(sections)`** runs on `build_sections` and on every later builder call (fixes, revisions, repairs), so a page fix can't unwire a section. Each section must have:
  - a registry entry and its Strapi component JSON;
  - its doc, its demo and its `catalog-demos` entry, reusing `componentDocumented`;
  - for an adopted one, its catalog entry no longer marked page-only.
- **QA's URLs** add:
  - every page a section was adopted from (it must look and work as before);
  - every adopted or new section's `/design-system/<name>` page.
  - The adopted routes are read from the catalog before the builder rewrites it.
- **`verdict`:** the stage 3 block is removed. Its summary now counts the sections, and the ones to adopt and build.
- **Prompts:**
  - Builder: the `landing_sections` workflow (every file `component.md` lists; for an adoption, the original page switches to the registered section) and the carousel rule.
  - Reviewer: adopted and new sections meet every component requirement, look like the plan's guide pattern, duplicate nothing, and the original page is otherwise unchanged.
  - QA: opens adopted-from pages and section catalog pages, and checks every carousel (`.swiper-initialized`, arrows, keyboard, swipe at 375 px).
- **Launchpad `landing.md`** (local commit): "built only from sections that already exist" gives way to "Sections the page needs" (registered → adopt → new, built before the page, never a placeholder). A conversion adopts its page's sections in the same run, and `MISSING-COMPONENTS.md` is only for what no run can make.
- **Tests:**
  - A "new section" scenario: the catalog conformance tests reach `build_sections`, and the section is committed with the page.
  - An adoption: QA opens `/lancamentos` and `/design-system/opening`.
  - Sent back to the builder: an adopted section still marked page-only, and a section without its doc.
  - 3 unit tests for `sectionsWired`.
  - `config.test.ts`: the builder runs on `claude opus xhigh` and has the swiper MCP.
  - The factory suite passes (472); the demo typecheck and biome are clean.

## Stage 5 (2026-12-07)

- **Checklist parsing:** `guideChecklist` (`design-guide.ts`) reads the numbered items under the guide's `## Design QA checklist` heading and joins wrapped lines onto their item. The loaded guide carries them as `checklist`. Launchpad's guide parses to its 12 items.
- **`QaOutput.design_checks`:** `[{ item, passed, note }]`, one entry per checklist item for a landing, and empty for a component.
- **New gate `designChecklist(checklist)`** on `ds_landing`'s QA:
  - Every item must be reported by its number.
  - `passed: true` is refused while an item fails, and the message names the item and QA's note. The existing fix round then takes the failure like any other blocking problem.
  - A guide without a checklist sets no check.
- **QA's URLs** add the guide's `reference_routes`: screenshot them at the same widths and compare. When the reference page is also one the run adopted from, that note is added to its line rather than a second line.
- **QA prompt:**
  - Judge the page item by item and report each in `design_checks`.
  - A failed item is a blocking problem that names the item, section and width.
  - An item that doesn't apply (a carousel rule on a page with none) passes as "does not apply".
- **Tests:**
  - 2 for `guideChecklist`, 3 for `designChecklist`.
  - A `ds_landing` scenario: QA is shown the reference page, and a report missing an item goes back to QA.
  - The factory suite passes (478); the demo typecheck and biome are clean.

## Stage 6: live runs against launchpad (2026-12-08)

The factory hub (pane `av:0.10`) was restarted on this branch with the user's OK. In launchpad, the old `dia-dos-pais` page was reverted with a commit (`81767ef`, reverting `94adacd`), and Strapi dropped the type. Requests went through the untracked ACP driver `demo/.ds-run.tmp.ts`, which was already in the tree and stays untracked.

### Run 1: `fa19f64c`, accepted

- **Request:** "/ds_landing Landing `dia-dos-pais` para o Dia dos Pais da Portinari."
  - This is the old request's topic without its restriction ("montada só com as seções já registradas"). Replayed word for word, the run would have tested that restriction against the guide, not the design flow.
- **Plan:** verdict `build`, 5 sections, following the guide's anatomy. Surfaces: dark, warm, base, warm, dark.

  | # | Section | Source | Guide pattern |
  |---|---|---|---|
  | 1 | `portinari-sections.hero` | adopt `lancamentos-hero` | Hero |
  | 2 | `portinari-sections.manifesto` | registered | Manifesto |
  | 3 | `portinari-sections.ambients-carousel` | new (`swiper-carousel`, `ambient-card`) | Ambients (carousel) |
  | 4 | `portinari-sections.stats-band` | registered | Figures |
  | 5 | `portinari-sections.cta-band` | registered | CTA band |

- **Phases:**
  - `build_sections` passed `sectionsWired` first time, `verify_1` passed first time, and `review_1` approved first time.
  - `qa_1` failed design check **#10** (the CTA labels had no "→") and passed the other 11.
  - The builder judged #10 to be copy. `content_qa` added the arrows, and `qa_2` passed.
- **Result:** 20 phases, **31m 56s, 18.27M tokens, $10.41**, against the old run's $2.68 (3 text bands).
  - Launchpad `c64182f`: the page, the new `hero` and `ambients-carousel` sections (with a `portinari.ambient` Strapi block), and `/lancamentos` using the shared hero.
- **The page** (QA's 1440 px screenshot): a full-bleed Carvalho hero ("O tempo que fica"), the warm manifesto, a Swiper carousel of 4:5 room cards with the 01 / 04 counter, a figures band, and the photo CTA band.
- **Incident:** Next (:3000) and Strapi (:1337) stopped at 00:32, the minute the run ended. The factory doesn't manage them (`dev-servers.ts`), and the factory hub was the only process restarted. The user restarted them.
- **Guide fix:** the guide was ambiguous about CTA arrows. The brand doc writes them in the copy ("Conheça o produto →"); the prototype draws them as an icon. Launchpad `781a5e0` makes the arrow part of the label text, and `0ed5754` (after run 2) adds the exception that a hero `#` link keeps only its ↓ icon.

After run 1, `/lancamentos` with the adopted hero was checked: one h1, the same 13 headings as before adoption, the hero's image and its 6 links, no overflow at 375 px, and no console errors.

### Run 2: `2461f2e2`, accepted

- **Request:** "/ds_landing Landing `colecao-argilas` da coleção Argilas da Portinari, com um carrossel de ambientes."
- **Plan:** 6 sections. Surfaces: dark, warm, base, base, warm, dark. Four of the six are led by a photo.
  - It **reused run 1's work**: `hero` and `ambients-carousel` are now registered, and neither was rebuilt.

  | # | Section | Source |
  |---|---|---|
  | 1 | `hero` | registered (built in run 1) |
  | 2 | `manifesto` | registered |
  | 3 | `collection` | adopt `lancamentos-collection-section` |
  | 4 | `ambients-carousel` | registered (built in run 1) |
  | 5 | `stats-band` | registered |
  | 6 | `cta-band` | registered |

- **Missing:** a third Argilas room photo, written to `MISSING-COMPONENTS.md` rather than invented. The carousel's third slide is the decorated tile.
- **Phases:** `build_sections`, `verify_1`, `review_1` and `qa_1` all passed first time. QA scored **12/12** checklist items with no fix round.
- **Result:** 16 phases, **21m 32s, 11.95M tokens, $8.12**. Launchpad `be4dba2`: the page and the adopted `collection` section (with a `portinari.swatch` block).
- **QA minors** (not blocking):
  - The hero's `#` button reads "Conheça a coleção → ↓". The run 1 arrow rule led the editor to add "→" next to the hero's ↓ icon. The guide is now fixed (`0ed5754`, narrowed in the next commit to the hero's primary button, the only link the hero draws ↓ on). The draft label was corrected through Strapi's MCP to "Conheça a coleção"; a read-back showed it was the draft's only change.
  - At 1440×900 the hero buttons sat on the fold. Cause: `LandingPage` padded `<main>` by `--header-h` under a solid header, while the full-height hero is meant to sit under a transparent one. Fixed in launchpad `0436cae`: a landing that opens with the hero gets the transparent header and no top padding. Checked at 1440, 768 and 375 on both landings, plus `/lancamentos` (unchanged) and `/mater` (no hero, unchanged).

### Outcome

|  | Old run (`94adacd`) | Run 1 | Run 2 |
|---|---|---|---|
| Sections | 3 text bands | 5, hero-led, Swiper carousel | 6, hero-led, collection + carousel |
| Built or adopted in-run | none | adopt `hero`, new `ambients-carousel` | adopt `collection` |
| Design QA | none | 11/12, then 12/12 after the fix round | 12/12 |
| Time · cost | ? · $2.68 | 31m 56s · $10.41 | 21m 32s · $8.12 |

- The design system grows with each run: run 2 adopted only one section, so it was 10 min and $2.29 cheaper than run 1.
- The cost now sits mostly in the Opus xhigh builder. If cost matters more than first-pass quality, `thinking: high` is the lever to try.
- Not done: the hub-only restart stopped launchpad's dev servers, and the user restarted them.

### Found after the runs: both landings were published

The two landings are published in Strapi: `dia-dos-pais` at 00:36:25 and `colecao-argilas` at 00:54:18 (local time).

- **Not the factory:** neither run's events contain a `publish_*` call, and the `FACTORY` token only has read, create and update on landings (`strapi/src/portinari-landings.ts`).
- **Timing:** dia-dos-pais was published after run 1 ended. colecao-argilas was published while run 2's QA was browsing Next.
- **Cause:** Strapi's request log shows `POST /content-manager/single-types/...` from the admin panel at 00:36:26 and 00:54:18, so both were published by hand in the admin.
- **The corrected label:** it was published from the admin at 01:09:11. The public `/colecao-argilas` now shows "Conheça a coleção ↓" and "Ver ambientes →", with no console errors.

### Run 3: `b61b9c23`, builder at `thinking: high`, accepted

- **Request:** "/ds_landing Landing `colecao-mood` da coleção Mood da Portinari, com uma comparação lado a lado dos acabamentos."
- **Plan:** 5 sections: `hero`, `manifesto` and `collection` (all registered), then `comparison` (adopted from `lancamentos-comparison`), then `cta-band`.
  - Missing: Mood finish figures, photos of the 15×15 finish faces, Mood room photos. That is why the plan has no figures band and no carousel.
- **Phases:** everything passed first time, QA scored **12/12**, and there was no fix round.
- **Result:** 16 phases, **20m 59s, 8.82M tokens, $7.20**. Launchpad `65d6ca1`.
- **QA minors**, all from the missing photos:
  - The same room photo appears three times.
  - Two comparison columns have no thumbnail.

**Builder cost per run** (from each run's `agent_end` events):

| Run | Thinking | `build_sections` | `build` | Builder total | Run total |
|---|---|---|---|---|---|
| 1 | xhigh | $4.00 · 9.6 min (2 sections) | $1.06 | $5.54 (with the $0.48 fix round) | $10.40 |
| 2 | xhigh | $2.52 · 5.6 min (1 adopted) | $0.82 | $3.34 | $8.13 |
| 3 | high | $1.56 · 4.0 min (1 adopted) | $0.50 | $2.06 | $7.21 |

- **Run 3 against run 2** (each adopted one section): the builder cost 38% less and the whole run 11% less, with the same first-pass result.
- **Caveat:** this is one run, and run 2's `collection` section was larger than run 3's `comparison`.
- **Decision:** `ds_builder` stays on Opus at `thinking: high`.

**Regression found in run 3:** every `MISSING-COMPONENTS.md` since stage 3 had empty entries. Run 2's has them too.
- **Cause:** stage 3 replaced the planner's example item with `missing_components: []`, so the planner sent names only.
- **Fixes:**
  - The example item is back, worded for images and figures.
  - A new plan gate, `missingDescribed`, refuses an entry without `purpose`, `placement` and `evidence`.
  - `renderMissingComponents` now writes entries as content to supply (what it is, where it goes, what asked for it, what the page shows meanwhile). It no longer says to request a `ds_component`, because a section is never missing now.
- The empty files from runs 2 and 3 in launchpad were left as they are.

**Test timeouts:** the three "every scenario" conformance tests loop over every scenario, and now take about 5 s on this machine. That is right at vitest's default limit, and a timed-out run also broke the next test. They now have a 30 s limit. Factory suite: 481 pass.
