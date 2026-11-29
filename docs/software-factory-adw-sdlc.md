# Software Factory: what ADW and SDLC mean

## ADW: AI Developer Workflow

An ADW is a fixed recipe of stages that run in order to do one kind of task. Agents run some stages and plain code runs the rest. The name comes from the project this factory was ported from, `disler/super-simple-software-factory`.

The 12 ADWs are defined in `demo/software-factory-acp/adw-catalog.ts` and implemented in `demo/software-factory-acp/adws/`.

### Stage kinds

Each stage is one of three kinds:

| Kind | What runs it | Examples |
|---|---|---|
| **agent** | An AI turn, played by a role: planner, builder, reviewer, documenter or scout. The roster in `configs/*.yaml` decides which agent and model plays each role | `plan`, `build`, `review_1`, `document` |
| **code** | Deterministic work, with no AI | `test_1` (runs the suite), `commit` (git), `changes` (captures the diff) |
| **engineer** | The human's request, recorded as the first stage | `request` |

### The 12 ADWs

| ADW | Roles | Stages |
|---|---|---|
| `prompt` | builder | One agent, one prompt, traced end to end |
| `scout` | scout | Finds and reports where things live in the code. Changes nothing |
| `plan` | planner | Turns a request into a spec the builder can implement without asking questions |
| `build` | builder | Implements the request. No commit, no tests |
| `build_review` | builder, reviewer | Build, then a reviewer rules on every requirement, with up to 2 revisions |
| `build_test` | builder | Build, then run the test suite. Failures go back to the builder, 3 rounds at most. No commit |
| `document` | documenter | Captures the diff against a base ref and writes it up for an engineer |
| `plan_build` | planner, builder | Plan → build → commit. No tests, no review |
| `plan_build_test` | planner, builder | Plan → build → test, with up to 3 fix rounds → commit only if the suite is green |
| `plan_build_test_quality` | planner, builder | Plan → build → lint/typecheck/build/test, with fix rounds → commit when clean |
| `quality` | none | Runs the deterministic quality checks only. No agents |
| `simple_sdlc` | planner, builder, reviewer, documenter | The full cycle, below |

The loop limits are constants in the catalog: `MAX_FIX_LOOPS = 3`, `BUILD_REVIEW_MAX_REVISIONS = 3` and `SDLC_MAX_REVISIONS = 2`. The descriptions above follow the catalog's own text.

### Running an ADW

- **In the chat,** pick the ADW in the sidebar's Software Factory picker, or start a message with its slash command:
  `/plan_build_test [--agent name] [--base ref] [--config id] <request>`.
- **On the Kanban board** (`demo/KANBAN-PLAN.md`), set an ADW on the card. Otherwise the kanban worker's chooser (Claude) picks one from the card's title, labels and description.

Each run is traced to the backend (`factory_runs` and `factory_phases`) and shown as a waterfall at `#/factory/<runId>`.

## SDLC: Software Development Life Cycle

SDLC is the standard sequence a change goes through: **plan → build → test → review → document**.

In this factory it is also the name of the most complete ADW, `simple_sdlc`, which runs that whole cycle (`adws/simple-sdlc.ts`):

1. **plan** (planner), then **commit_plan**
2. **build** (builder)
3. **test**, with up to 3 fix rounds (builder)
4. **review**, with up to 2 revisions (reviewer → builder), then **retest** when a revision was made and the reviewer approved it
5. **commit_build**
6. **changes** (captures the diff), **document** (documenter), then **commit_docs**

It ends with **three commits**: the plan, the code and the docs. It is the only ADW that uses all four roles.

"Simple" is relative. It is a basic version of a real development process, without deployment, multiple reviewers or human approval gates.

### When to use it

The kanban chooser's rules pick `simple_sdlc` for large features that should end up reviewed and documented. One example is a Stripe payments integration that handles real money. For a normal feature or fix, `plan_build_test` is the usual pick: it is cheaper and faster, and it still commits only a green test suite.
