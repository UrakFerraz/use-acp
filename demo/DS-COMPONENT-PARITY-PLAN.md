# ds_component parity: the component ADW follows the landing ADW's stages

Staged plan, branch `feat/ds-component-parity` (cut from `feat/ds-great-landings`). Full detail: `~/.claude/plans/the-design-system-landing-stateless-cray-of-614a2dee-5ffb-4627-aff1-062594568f31.md`.

`ds_landing` was refactored in DS-GREAT-LANDINGS-PLAN: the planner designs from the workspace's design guide, a `verdict` phase stops unclear requests, gates hold the plan to the guide, built sections are fully wired, and QA scores the guide's checklist. `ds_component` still runs the older flow.

**Models are already the same.** Both ADWs use `DESIGN_SYSTEM_ROSTER`: planner Opus medium, builder Opus high, reviewer Opus high, QA Opus medium, committer agy Gemini 4 Hydrogen (Low). Only a stale preset text says the builder is "xhigh". The work is the stages.

One commit per stage, test-first, stopping at each checkpoint. Each checkpoint: `npx vitest run demo/software-factory-acp demo/kanban-worker demo/lib/kanban --coverage.enabled=false`, the demo typecheck, and biome on the touched files.

| # | Stage | Status |
|---|---|---|
| 0 | Branch, plan doc, baseline | done (540 tests pass) |
| 1 | Plan schema + `componentTarget` | done (550 tests pass) |
| 2 | `verdict` phase | done (552 tests pass) |
| 3 | Carousel rule for components | done (556 tests pass) |
| 4 | Sections wired like a landing's | done (559 tests pass) |
| 5 | QA routes | done (561 tests pass) |
| 6 | QA design checklist (guide-declared subset) | done (567 tests pass) |
| 7 | Prompts and stale text | done (567 tests pass) |
| 8 | Live run against launchpad (needs OK) | |

## Review findings (Opus xhigh) that shape the stages

- `component` must accept an empty value, or an `unclear` plan fails validation before any gate runs.
- `componentTarget` must cover adopt of a component that exists but isn't page-only (`feature`, `details`), not only page-only adoption.
- The carousel gate needs an exemption for the carousel components themselves, and takes its sections as a parameter.
- Only `stopIfUnclear` moves out of the landing's `decide()`; its message and summary stay landing-specific.
- Component QA uses a guide-declared subset of the 16-item checklist (`component_checklist` frontmatter): about half the items only make sense for a whole page.
- Most test churn comes from the fixture builder, which must write registry and Strapi files once sections are wired.
- Planned-phase changes break nothing outside these tests: conformance tests skip `ds_*`, and the kanban contract lists ids only.
- Live-run candidate: **Split** (a clean create), not Feature (rendered inside `Collection`; adopting it could change `/lancamentos`).

## Baseline (2026-12-09)

36 test files, 540 tests pass.

## Results so far (stages 1–7)

Phases, `ds_component` against `ds_landing` (✱ = new in this plan):

| `ds_component` | `ds_landing` |
|---|---|
| request, preflight, brief | request, preflight, brief |
| plan (gates: `componentTarget` ✱, `reuseConsidered`, `carouselRule` ✱) | plan (gates: target, sections, anatomy, carousel) |
| verdict ✱ | verdict |
| spec | spec, document_missing |
| — | build_sections |
| build (sections: `sectionsWired` ✱) | build |
| verify / fix, review / revise, reverify | verify / fix, review / revise, reverify |
| — | strapi_ready, content |
| qa (guide checklist subset ✱; adopted-from and reference pages ✱) | qa (full checklist, reference pages) |
| fix_qa / verify_qa / qa_2, repair, commit_message, commit | the same |

Tests: 567 pass (factory, kanban worker, kanban lib).
