import { execFile } from "node:child_process";
import { BUILD_REVIEW_MAX_REVISIONS, MAX_FIX_LOOPS, QUALITY_OWNER } from "../adw-catalog.ts";
import { type Build, BuildOutput, type Review, ReviewOutput } from "../data-types.ts";
import { BlockedError, RecoverableError } from "../errors.ts";
import { artifactsExist, diffMatchesClaims, verdictConsistent } from "../gates.ts";
import { lowMemoryMessage } from "../memory-guard.ts";
import { asEnvelope, type QualityResult } from "../quality.ts";
import { recover } from "../recovery.ts";
import { commitWithMessage } from "./ds-component.ts";
import { record, request } from "./helpers.ts";
import type { AdwEnv, AdwFn } from "./types.ts";

/** The file the request asks for, and what running it must print */
export const HELLO_FILE = "hello.mjs";
export const HELLO_OUTPUT = "Hello, world!";

/** A round's suffix: nothing the first time, `_retry_<n>` in repair round n */
const tagged = (name: string, round: number) => (round === 0 ? name : `${name}_retry_${round}`);

/** Runs the built file the way a user would, and fails as recoverable when it says the wrong thing */
function runHello(workspace: string): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [HELLO_FILE],
      { cwd: workspace, timeout: 10_000 },
      (error, stdout, stderr) => {
        const out = `${stdout}${stderr}`.trim();
        resolve({ ok: !error && stdout.trim() === HELLO_OUTPUT, out: out || String(error ?? "") });
      },
    );
  });
}

/**
 * ADW hello_world -- the smallest real workflow, built to prove a run repairs itself.
 *
 * build -> verify/fix -> review/revise -> smoke (runs hello.mjs, a stand-in for a check of the
 * running result like strapi_ready) -> commit. Everything from the build to the smoke test runs
 * inside recover(): when any of it fails (an agent's `fail`, checks that stay red, a review that
 * never approves, a smoke test that prints the wrong thing), the builder repairs from the failure
 * text and the round runs again -- verify, review, smoke -- in the same run. `--fault` injects
 * failures on purpose (faults.ts) to show it.
 */
export const helloWorld: AdwFn = async (env, input) => {
  const { run } = env;
  await request(env, input, { faults: run.faults?.pending.map((f) => `${f.stage}:${f.kind}`) });
  await preflight(env);

  let current: Build | undefined;
  await recover(run, {
    stage: "smoke",
    repair: async (failure, round) => {
      current = await builderTurn(
        env,
        input,
        `repair_${round}`,
        {
          status: "fail",
          summary: failure,
          notes_for_next_agent: `The run failed with the error in summary. Fix the code so ${HELLO_FILE} prints exactly "${HELLO_OUTPUT}", then report every file you changed.`,
        },
        "Repair what made the last round fail, from its error",
      );
    },
    attempt: async (round) => {
      if (!current) {
        current = await builderTurn(
          env,
          input,
          tagged("build", round),
          undefined,
          "Implement the request",
        );
      }
      current = await checksWithFixes(env, input, round, current);
      current = await reviewWithRevisions(env, input, round, current);
      await smoke(env, round);
    },
  });

  await commitWithMessage(env, input, current?.summary || `say ${HELLO_OUTPUT}`);
  return { accepted: true };
};

function preflight(env: AdwEnv): Promise<void> {
  return env.run.phase(
    {
      name: "preflight",
      kind: "code",
      owner: QUALITY_OWNER,
      description: "Check there is memory for a run, before any agent spends tokens",
    },
    async (ph) => {
      const low = env.memory ? lowMemoryMessage(env.memory) : undefined;
      if (low) throw new BlockedError(low);
      ph.phase.summary = "memory ok";
    },
  );
}

function builderTurn(
  env: AdwEnv,
  input: { prompt: string },
  name: string,
  previous: object | undefined,
  description: string,
): Promise<Build> {
  return env.run.phase({ name, kind: "agent", owner: "builder", retries: 1, description }, (ph) =>
    ph.call({ output: BuildOutput, prompt: input.prompt, previous, gates: [diffMatchesClaims] }),
  );
}

/** verify_i / fix_i; checks still red after the fixes are a recoverable failure of the round */
async function checksWithFixes(
  env: AdwEnv,
  input: { prompt: string },
  round: number,
  build: Build,
): Promise<Build> {
  let current = build;
  for (let i = 1; i <= MAX_FIX_LOOPS; i++) {
    const checks: QualityResult = await env.run.phase(
      {
        name: tagged(`verify_${i}`, round),
        kind: "code",
        owner: QUALITY_OWNER,
        description: `${HELLO_FILE} parses and prints "${HELLO_OUTPUT}"`,
      },
      async (ph) => {
        const result = await env.quality.runQuality();
        record(ph, result);
        return result;
      },
    );
    if (checks.passed) return current;
    if (i === MAX_FIX_LOOPS) {
      throw new RecoverableError(
        `the checks still fail after ${MAX_FIX_LOOPS - 1} fix(es): ${checks.checks
          .filter((c) => !c.passed && !c.skipped)
          .map((c) => c.name)
          .join(", ")}`,
      );
    }
    current = await builderTurn(
      env,
      input,
      tagged(`fix_${i}`, round),
      asEnvelope(checks, "verification"),
      "Repair what the checks reported, from their verbatim output",
    );
  }
  return current;
}

/** review_i / revise_i; a review that never approves is a recoverable failure of the round */
async function reviewWithRevisions(
  env: AdwEnv,
  input: { prompt: string },
  round: number,
  build: Build,
): Promise<Build> {
  let current = build;
  for (let i = 1; i <= BUILD_REVIEW_MAX_REVISIONS; i++) {
    const built = current;
    const review: Review = await env.run.phase(
      {
        name: tagged(`review_${i}`, round),
        kind: "agent",
        owner: "reviewer",
        description: "Rule on every requirement in the request, against the code on disk",
      },
      (ph) =>
        ph.call({
          output: ReviewOutput,
          prompt: input.prompt,
          previous: built,
          gates: [artifactsExist, verdictConsistent],
        }),
    );
    if (review.approved) return current;
    if (i === BUILD_REVIEW_MAX_REVISIONS) {
      throw new RecoverableError(
        `the reviewer still blocks after ${BUILD_REVIEW_MAX_REVISIONS - 1} revision(s): ${(review.blocking ?? []).join("; ") || review.summary}`,
      );
    }
    current = await builderTurn(
      env,
      input,
      tagged(`revise_${i}`, round),
      review,
      "Close every blocking finding the reviewer named",
    );
  }
  return current;
}

/** Runs hello.mjs the way a user would: the stand-in for a check of the running result */
function smoke(env: AdwEnv, round: number): Promise<void> {
  return env.run.phase(
    {
      name: tagged("smoke", round),
      kind: "code",
      owner: QUALITY_OWNER,
      description: `Run ${HELLO_FILE}: it must print "${HELLO_OUTPUT}"`,
    },
    async (ph) => {
      const { ok, out } = await runHello(env.run.workspace);
      ph.log({ output: out.slice(0, 500) });
      if (!ok) {
        throw new RecoverableError(
          `node ${HELLO_FILE} printed ${JSON.stringify(out.slice(0, 300))}, not "${HELLO_OUTPUT}"`,
        );
      }
      ph.phase.summary = `printed "${HELLO_OUTPUT}"`;
    },
  );
}
