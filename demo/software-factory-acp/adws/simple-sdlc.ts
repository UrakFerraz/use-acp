import { MAX_FIX_LOOPS, SDLC_MAX_REVISIONS } from "../adw-catalog.ts";
import { asEnvelope as changesEnvelope } from "../changes.ts";
import {
  type Build,
  BuildOutput,
  DocumentOutput,
  PlanOutput,
  type Review,
  ReviewOutput,
} from "../data-types.ts";
import { artifactsExist, diffMatchesClaims, filesNonEmpty, verdictConsistent } from "../gates.ts";
import { asEnvelope, type QualityResult } from "../quality.ts";
import {
  commit,
  DOCUMENT_NOTES,
  logChanges,
  record,
  request,
  TEST_DESCRIPTION,
} from "./helpers.ts";
import type { AdwFn } from "./types.ts";

/**
 * ADW Simple SDLC -- plan, build, test and fix, review and revise, document. Three commits:
 * the plan (on record before any code exists to blur it), the code (only green and approved),
 * and the docs (beside the code they describe).
 */
export const simpleSdlc: AdwFn = async (env, input) => {
  const { run } = env;
  // pinned before this run commits anything, so the documenter sees the whole run's change
  const baseline = await env.git.rev("HEAD");
  await request(env, input, { baseline: baseline.slice(0, 7) });

  const plan = await run.phase(
    {
      name: "plan",
      kind: "agent",
      owner: "planner",
      description: "Turn the request into an implementable plan",
    },
    (ph) =>
      ph.call({ output: PlanOutput, prompt: input.prompt, gates: [artifactsExist, filesNonEmpty] }),
  );
  await run.phase(
    {
      name: "commit_plan",
      kind: "code",
      owner: "git",
      description: "Put the spec on record before any code exists to blur it",
    },
    (ph) => commit(env, ph, plan),
  );
  let build: Build = await run.phase(
    { name: "build", kind: "agent", owner: "builder", description: "Implement the plan exactly" },
    (ph) =>
      ph.call({
        output: BuildOutput,
        prompt: input.prompt,
        previous: plan,
        gates: [diffMatchesClaims],
      }),
  );

  const runTests = (name: string, description: string) =>
    run.phase({ name, kind: "code", owner: "quality", description }, async (ph) => {
      const result = await env.quality.runTests();
      record(ph, result);
      return result;
    });

  let test: QualityResult | undefined;
  for (let i = 1; i <= MAX_FIX_LOOPS; i++) {
    test = await runTests(`test_${i}`, TEST_DESCRIPTION);
    if (test.passed) break;
    const failing = test;
    build = await run.phase(
      {
        name: `fix_${i}`,
        kind: "agent",
        owner: "builder",
        retries: 1,
        description: "Repair what the suite reported, from its verbatim output",
      },
      (ph) =>
        ph.call({
          output: BuildOutput,
          prompt: input.prompt,
          previous: asEnvelope(failing, "tests"),
          gates: [diffMatchesClaims],
        }),
    );
  }

  let review: Review | undefined;
  let revised = false;
  for (let i = 1; i <= SDLC_MAX_REVISIONS; i++) {
    const built = build;
    review = await run.phase(
      {
        name: `review_${i}`,
        kind: "agent",
        owner: "reviewer",
        description: "Confirm the build matches the plan",
      },
      (ph) =>
        ph.call({
          output: ReviewOutput,
          prompt: input.prompt,
          previous: built,
          gates: [artifactsExist, verdictConsistent],
        }),
    );
    if (review.approved || i === SDLC_MAX_REVISIONS) break;
    const blocking = review;
    build = await run.phase(
      {
        name: `revise_${i}`,
        kind: "agent",
        owner: "builder",
        retries: 1,
        description: "Close the reviewer's blocking findings",
      },
      (ph) =>
        ph.call({
          output: BuildOutput,
          prompt: input.prompt,
          previous: blocking,
          gates: [diffMatchesClaims],
        }),
    );
    revised = true;
  }

  // A revision edited code after the suite last ran, so the green light is stale. Re-run it
  // rather than commit on a result that predates the change.
  if (revised && review?.approved) {
    test = await runTests(
      "retest",
      "Re-run the suite -- the revision changed code after the last green result",
    );
  }

  // Red tests or a rejected review stop the chain here: the code stays uncommitted and nothing
  // is documented, because there is nothing worth describing yet. The plan commit stands.
  const verified = test?.passed === true && review?.approved === true;
  if (verified) {
    const built = build;
    await run.phase(
      {
        name: "commit_build",
        kind: "code",
        owner: "git",
        description: "Land the code only now: green suite, approved review",
      },
      (ph) => commit(env, ph, built),
    );
    const changes = await run.phase(
      {
        name: "changes",
        kind: "code",
        owner: "git",
        description: "Diff the whole run against its pinned baseline, for the documenter",
      },
      async (ph) => {
        const captured = await env.changes.capture({ base: baseline });
        logChanges(ph, captured, "there is nothing to document.");
        return captured;
      },
    );
    const doc = await run.phase(
      {
        name: "document",
        kind: "agent",
        owner: "documenter",
        retries: 1,
        description: "Write up the completed change",
      },
      (ph) =>
        ph.call({
          output: DocumentOutput,
          prompt: input.prompt,
          previous: changesEnvelope(changes, DOCUMENT_NOTES),
          gates: [artifactsExist, filesNonEmpty],
        }),
    );
    await run.phase(
      {
        name: "commit_docs",
        kind: "code",
        owner: "git",
        description: "Ship the write-up in its own commit, beside the code it describes",
      },
      (ph) => commit(env, ph, doc),
    );
  }

  return { accepted: verified, reason: "the suite or the review never came back clean" };
};
