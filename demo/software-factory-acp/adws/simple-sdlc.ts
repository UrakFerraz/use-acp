import { resolveBase } from "../changes.ts";
import { MAX_FIX_LOOPS } from "./plan-build-test.ts";
import {
  buildStep,
  changesStep,
  commitMessage,
  commitStep,
  documentStep,
  fixStep,
  planStep,
  reviewStep,
  reviseStep,
  testStep,
} from "./steps.ts";
import type { AdwFn } from "./types.ts";

/** Up to two revise/re-review rounds before giving up on approval. */
export const MAX_REVISION_LOOPS = 2;

/**
 * Full loop: pin a baseline, plan, build with a fix loop, review with a revise loop (retesting
 * only if a revision happened after the last green test), then document. Three commits total:
 * commit_plan, commit_build (only once verified — tests green AND review approved) and
 * commit_docs.
 */
export const simpleSdlc: AdwFn = async (run, userPrompt) => {
  // Pinned once, up front: resolveBase() is HEAD-relative when no base branch exists, and this
  // run's own commits must not shift what "changed in this run" means by the time changes.ts
  // captures the diff at the very end.
  const baseline = await resolveBase(run.git, {});

  const planEnvelope = await planStep(run, userPrompt);
  await commitStep(run, "commit_plan", commitMessage(run.adwId, planEnvelope));

  let buildEnvelope = await buildStep(run, userPrompt, planEnvelope);

  let verify = await testStep(run, "test_1");
  let fixRound = 0;
  while (!verify.passed && fixRound < MAX_FIX_LOOPS) {
    fixRound++;
    buildEnvelope = await fixStep(
      run,
      `fix_${fixRound}`,
      `Fix the failing tests:\n${verify.failures.join("\n")}`,
      verify,
    );
    verify = await testStep(run, `test_${fixRound + 1}`);
  }
  const testsGreenBeforeReview = verify.passed;

  let reviewEnvelope = await reviewStep(run, "review", userPrompt, buildEnvelope);
  let revisedSinceLastGreenTest = false;
  let revisionRound = 0;
  while (!reviewEnvelope.approved && revisionRound < MAX_REVISION_LOOPS) {
    revisionRound++;
    buildEnvelope = await reviseStep(
      run,
      `revise_${revisionRound}`,
      `Address this review feedback:\n${reviewEnvelope.blocking.join("\n")}`,
      reviewEnvelope,
    );
    revisedSinceLastGreenTest = true;
    reviewEnvelope = await reviewStep(
      run,
      `review_${revisionRound + 1}`,
      userPrompt,
      buildEnvelope,
    );
  }

  let testsGreen = testsGreenBeforeReview;
  if (revisedSinceLastGreenTest) {
    const retest = await testStep(run, "retest");
    testsGreen = retest.passed;
  }

  if (!testsGreen || !reviewEnvelope.approved) {
    return {
      accepted: false,
      reason: !testsGreen
        ? "tests failing after the fix/revision loops"
        : "review not approved after the revision loop",
    };
  }

  await commitStep(run, "commit_build", commitMessage(run.adwId, buildEnvelope));

  const changesEnvelope = await changesStep(run, baseline.commit);
  const documentEnvelope = await documentStep(run, userPrompt, changesEnvelope);
  await commitStep(run, "commit_docs", commitMessage(run.adwId, documentEnvelope));

  return { accepted: true };
};
