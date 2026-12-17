import { DEPLOY_OWNER, GIT_OWNER } from "../adw-catalog.ts";
import type { Deployer } from "../deployer-client.ts";
import { BlockedError } from "../errors.ts";
import { pushBranch, remoteBranchSha } from "../git.ts";
import { request } from "./helpers.ts";
import { jobPhase, PRODUCTION, PRODUCTION_BRANCH, type ReleaseEnv, smoke } from "./lp-release.ts";
import type { AdwEnv, AdwFn } from "./types.ts";

/** The release to undo and production's branch before it: `Revert <sha> back to <base>` */
export const REVERT_REQUEST = /\b([0-9a-f]{40})\b\s+back to\s+([0-9a-f]{40})\b/;

const short = (sha: string) => sha.slice(0, 7);

function releaseOf(env: AdwEnv): ReleaseEnv {
  if (!env.release) throw new Error("lp_revert needs env.release (adwEnv provides it)");
  return env.release;
}

interface RevertPlan {
  /** the tag that ran before the release: what the deployer starts again */
  from: string;
  /** production's branch before the release: what it moves back to */
  base: string;
  /** whether an earlier attempt already did that part */
  rolledBack: boolean;
  reset: boolean;
}

/**
 * ADW lp_revert -- undoes one release, the Kanban card's "Reverter".
 *
 * preflight (that release is the newest: production runs it and production's branch holds it;
 * the deployer's history says which tag ran before) -> the deployer starts that tag again (it
 * smoke tests it) -> production's branch back to where it was before the release (commits pushed
 * there and never deployed alone stay) -> the public smoke test.
 *
 * Only the newest release can be undone this way: with a later one on top, going back would undo
 * that one too, so the preflight refuses and the change is reverted by a new card instead. A retry
 * picks up where an earlier attempt stopped. The card's branch stays, to approve it again.
 */
export const lpRevert: AdwFn = async (env, input) => {
  const { run } = env;
  const rel = releaseOf(env);
  const [, sha, base] = REVERT_REQUEST.exec(input.prompt) ?? [];
  await request(
    env,
    input,
    { sha: sha ?? "(none)", base: base ?? "(none)" },
    "Capture which release to undo",
  );
  if (!sha || !base) {
    throw new BlockedError("name the release to undo and the base: `Revert <sha> back to <base>`");
  }

  const plan: RevertPlan = await run.phase(
    {
      name: "preflight",
      kind: "code",
      owner: DEPLOY_OWNER,
      description: `Check ${short(sha)} is the newest release, and find what ran before it`,
    },
    async (ph) => {
      const deployer = rel.deployer;
      if (!deployer) {
        throw new BlockedError(
          "no deployer here (DEPLOYER_TOKEN unset): reverting needs production",
        );
      }
      const status = await deployer.status();
      if (status.job) {
        throw new BlockedError(`the deployer is busy with ${status.job.action} ${status.job.id}`);
      }
      const entry = [...(await deployer.history())]
        .reverse()
        .find((e) => e.action === "deploy" && e.tag === sha && e.result === "ok" && e.from);
      if (!entry?.from) {
        throw new BlockedError(`the deployer's history has no successful deploy of ${short(sha)}`);
      }
      const from = entry.from;
      const { next, strapi } = status.running;
      const rolledBack = next === from && strapi === from;
      if (!rolledBack && (next !== sha || strapi !== sha)) {
        throw new BlockedError(
          `production runs ${short(next ?? "?")}, not ${short(sha)}: a later release is on top, so going back would undo it too. Revert the change through a new card`,
        );
      }
      const onBranch = await remoteBranchSha(run.git, rel.remote, PRODUCTION);
      const reset = onBranch === base;
      if (!reset && onBranch !== sha) {
        throw new BlockedError(
          `${PRODUCTION} is at ${short(onBranch || "?")}, not ${short(sha)}: something was pushed after the release`,
        );
      }
      await run.git.run(["fetch", "-q", rel.remote, PRODUCTION]);
      const ancestor = await run.git.run(["merge-base", "--is-ancestor", base, sha]);
      if (ancestor.code !== 0) {
        throw new BlockedError(`${short(base)} is not where ${short(sha)} was released from`);
      }
      ph.phase.summary = `${short(sha)} → ${short(from)} running, ${PRODUCTION} → ${short(base)}${rolledBack ? " (already rolled back)" : ""}`;
      return { from, base, rolledBack, reset };
    },
  );

  await run.phase(
    {
      name: "rollback",
      kind: "code",
      owner: DEPLOY_OWNER,
      description: `Start ${short(plan.from)} again through the deployer, which smoke tests it`,
    },
    async (ph) => {
      if (plan.rolledBack) {
        ph.phase.summary = `${short(plan.from)} already running`;
        return;
      }
      const job = await jobPhase(env, ph, (onLine) =>
        (rel.deployer as Deployer).rollback(plan.from, onLine, run.signal),
      );
      if (job.state !== "ok") {
        throw new Error(
          `the rollback to ${short(plan.from)} ended ${job.state}: run lp.sh status and lp.sh logs`,
        );
      }
      ph.phase.summary = `${short(plan.from)} running`;
    },
  );

  await run.phase(
    {
      name: "reset",
      kind: "code",
      owner: GIT_OWNER,
      description: `Move ${PRODUCTION} back to ${short(plan.base)}, where the release started`,
    },
    async (ph) => {
      if (!plan.reset) {
        await pushBranch(run.git, {
          remote: rel.remote,
          source: plan.base,
          branch: PRODUCTION,
          allowed: PRODUCTION_BRANCH,
          expect: sha,
        });
      }
      ph.phase.summary = `${PRODUCTION} at ${short(plan.base)}`;
    },
  );

  await smoke(env, rel);
  return {
    accepted: true,
    note: `Production runs ${short(plan.from)} again and ${PRODUCTION} is back at ${short(plan.base)}: ${short(sha)} is undone. The card's branch is kept, to approve it again.`,
    outputs: { reverted: { from: sha, to: plan.base } },
  };
};
