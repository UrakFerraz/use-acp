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
| 8 | Live run against launchpad (needs OK) | done (run 47af1dcf accepted) |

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

## Stage 8: live run against launchpad (2026-12-09)

Launchpad's `DESIGN/DESIGN.md` got `component_checklist: [4, 6, 7, 8, 9, 10, 11, 13]` (local commit `fa38446`). Item 5 (the hero `h1`, section ids) and 12, 14, 15 are page-level, so the list drops them: the plan's draft list had 5. The factory hub (pane `av:0.10`) was restarted on this branch; launchpad's dev servers (tmux session `launchpad`) stayed up.

### Run `47af1dcf`, accepted

- **Request:** "/ds_component Seção Split do design system da Portinari: uma coluna de texto … ao lado de um detalhe retrato em foto, com uma variante que inverte os lados. Siga o padrão Split do guia de design."
- **Phases (18):** request, preflight, brief, plan, **verdict**, spec, build, verify_1, review_1, revise_1, review_2, reverify, qa_1, fix_qa, verify_qa, qa_2, commit_message, commit.
- **Gates that passed:** the plan's `component_target`, `reuse_considered` and `carousel_rule`; the builder's `sections_wired`, on the build and on both later builder calls; QA's `design_checklist` on both rounds, reporting **all 8 items** of the subset, and `console_clean`.
- **Result:** **23m 48s, 7.33M tokens, $5.35**, against $7.20–10.41 for the landing runs.
- **Launchpad `e0a9d9b`:** the Split section (`split.tsx`, adapter, doc, demo), `split.json` Strapi component, registry and catalog entries, the spec, and `split` added to the four landings' dynamic zones.
- **Checked afterwards:** `check-strapi-schemas` passes (49 components), `/design-system/split` answers 200, and QA's 1440 screenshot shows the doc and a two-row demo with the sides swapped.

### Found in the run

- **QA output was committed.** The commit held `.playwright-mcp/console-….log` (1482 lines) and a page snapshot: launchpad's own project `.mcp.json` has a `playwright` server without the roster's `--output-dir`, and the QA agent used it. Launchpad `ef005e9` untracks them and ignores `.playwright-mcp/`. **Fixed in the factory:** the leak came from the builder, which is unrestricted and opened a browser through that project server; the factory then recorded the files as its work and committed them. New roster default `defaults.tool_output` (`.playwright-mcp/`, `.playwright-cli/`): every agent may always write those directories, and `Run.recordTouched` drops what lands there, so it is never committed. A read-only agent whose tool writes there no longer breaches either. Tests: `agents.test.ts`, `runner.test.ts`, `config.test.ts` (569 pass).
- **Not tried:** adopting an existing component (`feature`, `details`) or a page-only entry; the live run was a create.
