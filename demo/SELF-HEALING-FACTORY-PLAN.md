# Self-healing factory runs: staged plan

## Why

- **A failure ends the run today.** When a phase throws, the run is over. That covers four cases:
  - an agent reports `status: "fail"`;
  - a gate still fails after its retry;
  - `strapi_ready` raises `BlockedError` because Strapi never loaded the new schema;
  - an agent's ACP connection closes.
- **The runner treats any failed phase as the end of the run.**
  - `Run.phase()` in `runner.ts` records `fail` and immediately writes the run's status as `fail`.
  - `Run.finish()` accepts a run only when every phase is `success`.
- **Only two places loop:**
  - the checks, through `checksWithFixes` (`verify_i` → `fix_i`);
  - the reviews, through `reviewWithRevisions` (`review_i` → `revise_i`).

  Everything else stops the run, often after 20 minutes of good work. The landing runs on 2026-12-06 died this way twice: `strapi_ready` in one, and a builder `fail` at `revise_1` in another.
- **The aim** is that a run doesn't stop until its workflow ends. A recoverable failure goes back into the development loop in the same run: repair → verify → review → revise, then the failed stage again. A budget caps the rounds; a run gives up only when the budget is spent, or when the failure isn't something code can fix.
- **How it gets proven:**
  - a `hello_world` ADW;
  - a roster that runs only agy's cheapest model;
  - faults injected on purpose into named stages.

## What stays a hard stop
- the user cancels, or the memory guard trips;
- `PermissionBreach`;
- the preflight's `BlockedError`: the environment, not the code, is wrong (dev server down, memory short);
- the recovery budget is spent.

## Stages

| # | Stage | Touches | Checkpoint |
|---|---|---|---|
| A | This plan | `demo/SELF-HEALING-FACTORY-PLAN.md` | You read it; one commit |
| B | Engine: recoverable failures | `runner.ts`, `errors.ts`, `adws/helpers.ts`, `adw-catalog.ts` (`MAX_RECOVERIES`), tests | unit tests, `npx tsc --noEmit -p demo`, `pnpm lint:ci` (my files) |
| C | Fault injection | `faults.ts` (new), `adw-catalog.ts` (`--fault`), `runner.ts` hook, tests | unit tests: each fault fires once at its stage, then never again |
| D | `hello_world` ADW + cheap agy roster | `adws/hello-world.ts`, `adws/index.ts`, `adw-catalog.ts`, `configs/sssf.agy-cheap.config.yaml`, `prompts/hello_*` if needed, the kanban contract and chooser, tests | scripted-member tests: every fault ends ✅ with the recovery phases in the trace |
| E | Real runs on agy | `~/dev/factory-hello` (new scratch git repo with `.factory/`), a temp driver in `demo/` (untracked) | one run per fault through hub 3009, each ✅ in one run. I report the phases, tokens and cost of each. |
| F | Apply it to the design-system ADWs | `adws/ds-component.ts`, `adws/ds-landing.ts`, tests | `strapi_ready`, content, QA and agent `fail`s recover. Then you choose: rerun the Principal landing. |

### B: The engine
- **`RecoverableError` (`errors.ts`):** a failure that code can fix. `classify(error)` returns one of three kinds:
  - **`hard`:** `CancelledError`, `PermissionBreach`, an aborted signal, or a `BlockedError` from preflight;
  - **`agent`:** an agent `fail` status, a gate failure or an `AgentTimeoutError`, which repair can fix;
  - **`infra`:** `ACP connection closed`. The member is reconnected and the same stage retried once before it counts as a failure.
- **`Run.phase()`:** a failure caught by a recovery wrapper no longer writes the run's status as `fail`. The phase ends with `outcome: "recovered"` once its retry passes, and `finish()` doesn't count a recovered phase against the run. The trace still shows the failed attempt, with its error.
- **`recover(env, stage, repair, opts)` in `adws/helpers.ts`:** runs `stage()`. On a recoverable failure it:
  1. runs `repair_i`, the builder, with the error text as its previous envelope;
  2. runs `verify` (with the existing fix loop);
  3. runs `review`, and `revise` if the review asks for it;
  4. runs the stage again as `<stage>_retry_i`.

  It stops after `MAX_RECOVERIES` rounds (default 3).
- **Tests (`runner.test.ts`, `helpers.test.ts`):** recovered phases keep the run green; a hard error passes straight through; the budget runs out into a clear reason.

### C: Faults
- `--fault <stage>[:<kind>][,…]` in the ADW command, for example `/hello_world --fault smoke:throw,verify:corrupt Say hello`.
- **Kinds:**
  - **`throw`:** the stage raises a recoverable error, like a Strapi build failure;
  - **`agent_fail`:** the stage's agent envelope is replaced by `status: "fail"`, like the builder at `revise_1`;
  - **`corrupt`:** before the stage runs, the factory breaks the file the build wrote, so the checks find a real error to repair.
- Each fault fires **once**, the first time its stage runs, and is logged in the trace as `fault_injected`. A retry runs clean, so only real repair makes it pass.
- Faults are off unless the command names them, and they're refused outside the `hello_world` ADW, so a real run can't carry them by mistake.

### D: `hello_world` and the cheap roster
- **Phases:**
  1. request
  2. preflight (memory guard)
  3. build
  4. verify
  5. review
  6. revise (if the review asks)
  7. **smoke**, a code phase: runs `node hello.mjs` and expects `Hello, world!`
  8. commit

  `smoke` is the stand-in for `strapi_ready`: a check of the running result, after review.
- **Workspace checks (`.factory/` in the scratch repo):**
  - `test`: `node .factory/check-hello.mjs`;
  - `lint`: `node --check hello.mjs`.
- **`configs/sssf.agy-cheap.config.yaml`:** every role (builder, reviewer, committer) runs on agy `Gemini 4 Hydrogen (Low)` with `thinking: low`. No Claude, no OpenCode.
- **Tests:** scripted members cover a clean run, `smoke:throw`, `verify:corrupt`, `revise:agent_fail`, all faults at once, and a fault that never heals (the budget runs out, the run fails with its reason).

### E: Real runs
- **The workspace:** `~/dev/factory-hello` is a fresh `git init` with `.factory/` (the checks and a short playbook) and an initial commit. It isn't launchpad, so a broken run can't touch your project.
- **The driver:** it opens a session on hub 3009 with `cwd` set to `~/dev/factory-hello`. The workspace comes from the session's cwd, so no new hub is needed. It runs detached, as before, with the memory sampler.
- **The runs:**
  1. clean;
  2. `smoke:throw`;
  3. `verify:corrupt`;
  4. `revise:agent_fail` (plus a review that blocks once);
  5. everything at once.
- **Done when:** each ends ✅ in one run, `git log` in the scratch repo has one commit per run, and the trace shows `fault_injected`, `repair_i` and `<stage>_retry_i`.

### F: The design-system ADWs
- `strapi_ready`, `content`, `qa` and every agent phase run inside `recover()`. A Strapi schema error goes back to the builder with Strapi's log tail, then through verify, review and revise, and `strapi_ready` runs again.
- Preflight stays a hard stop.

## Constraints
- **Commits:** one per stage, in pt-BR with an `area:` prefix, staging only my own files.
- **Branches:**
  - this branch, `feat/factory-self-healing`, starts from `feat/factory-memory-guard`;
  - nothing gets pushed until the end, and then only to `fork`.
- **Launchpad:** untouched until stage F's rerun, and you choose that one.
- **Runs:** before each real run, preflight checks memory (`FACTORY_MIN_HEADROOM_MB`).

## Stage E: results (2026-12-07, agy Gemini 4 Hydrogen (Low) everywhere)

| Run | Faults | Result | Stages | Time | Tokens | What happened |
|---|---|---|---|---|---|---|
| `10a447c4` | none | ✅ | 8 | 50 s | 69k | build → verify → review → smoke → commit |
| `d764d868` | `smoke:throw` | ✅ | 12 | 67 s | 80k | smoke failed → `repair_1` → verify, review, smoke again → commit |
| `2a01e9f6` | `verify:corrupt` | ✅ | 10 | 59 s | 81k | the corrupted `hello.mjs` failed `verify_1` → `fix_1` → `verify_2` passed |
| `3f81032d` | `build:agent_fail`, `verify:corrupt`, `smoke:throw` | ✅ | 15 | 79 s | 90k | build failed → `repair_1`; in that round `verify_1_retry_1` caught the corruption → `fix_1_retry_1`; `smoke_retry_1` failed → `repair_2` → the third round passed |
| `cfe19aa4` | `review:reject`, `revise:agent_fail` | ✅ | 12 | 61 s | 67k | the forced block sent it to `revise_1`, which failed → `repair_1` → the round ran again |

- **Every run ended ✅ in one run, with one commit.** Before each run, the scratch repo (`~/dev/factory-hello`) gets a reset commit that removes `hello.mjs`.
- **Found by the real runs:**
  - **The factory crashed at start-up** with "ACP connection closed". `RecoveryExhaustedError` used TypeScript parameter properties, and Node's `--experimental-strip-types`, which the hub uses, can't run them; vitest and tsc accept them. Fixed in `beaedd9`, with a test that loads the ADW modules under Node itself.
  - **"Nothing to commit".** A second run in the same repo found `hello.mjs` already right and committed nothing. Fixed in the matrix with the reset commit, not in the factory.
  - **The revise fault never fired.** The cheap reviewer approves on its first try, so `revise:agent_fail` alone never runs. The new fault kind `reject` turns the review's verdict into a block, which forces the revise path (`73159ce`).
- **How to reproduce:**
  - `~/.cache/use-acp/hello-matrix.sh` runs the matrix with `demo/.hello-run.tmp.ts`, an untracked driver;
  - `START=<n> FAULT_SETS="<set> …"` picks the runs;
  - the logs go to `~/.cache/use-acp/hello-<n>.log` and `hello-matrix.log`.

## Stage F: done (2026-12-07)

- **`developUntilDone` (`adws/ds-component.ts`)** runs a design-system run's whole delivery inside `recover()`: the build, the checks with their fixes, the review with its revisions, then the ADW's tail. A round that fails (checks still red after their fixes, a reviewer that never approves, a QA that keeps finding problems, a phase that throws) goes to the builder as `repair_<n>`, with the failure text; the round then runs again as `<phase>_retry_<n>`, up to 3 rounds. `RecoveryExhaustedError` becomes `{ accepted: false, reason }`.
- **`ds_component`**: QA runs inside the loop.
- **`ds_landing`**: Strapi readiness, the content draft and QA all run inside it.
  - `strapi_ready` throws a recoverable error with the schema paths and the check to run when Strapi is up but never serves the type; the builder repairs it and the round runs again.
  - When Strapi stops answering altogether it throws `BlockedError`, because only the engineer can restart it.
- **What stays a hard stop:** cancel, the memory guard, permission breach, preflight, and `BlockedError`.
- **Both catalog entries** list `repair_1` as an optional phase. Retry rounds appear in the trace as `<phase>_retry_<n>`.
- **Tests:** 480 in the factory, kanban and catalog suites, including recoveries that end accepted (checks red for a whole round, QA failing twice, Strapi serving only on the second wait) and the cases that still stop.
- **Not run on the real landing yet.** That rerun is your call: it takes Strapi, the Next dev server and Claude's plan, build and QA phases.
