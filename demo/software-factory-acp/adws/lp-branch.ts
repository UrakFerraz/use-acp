import { GIT_OWNER } from "../adw-catalog.ts";
import { BlockedError } from "../errors.ts";
import { pushBranch, refExists, remoteBranchSha, remoteUrl, rev } from "../git.ts";
import { LAUNCHPAD_REPO, RELEASE_BRANCH } from "./lp-release.ts";
import type { AdwEnv, AdwInput } from "./types.ts";

/**
 * The branch a launchpad run works on. In launchpad (the workspace's remote is its repository)
 * every code run starts on `aos/<card>` -- cut from production, or the card's branch when it
 * already exists -- and pushes it when the work is verified; the engineer approves it on the card
 * and lp_release puts it in production. Anywhere else a run works on the checked-out branch, as
 * before, and pushes nothing.
 */
export interface WorkBranch {
  branch: string;
  remote: string;
  /** production's sha when the run started */
  base: string;
  /** The branch checked out before the run, which a run that commits nothing goes back to */
  previous: string;
}

const PRODUCTION = "production";

function remoteOf(env: AdwEnv): string {
  return env.release?.remote ?? "origin";
}

/** Whether the run's workspace is the launchpad: its remote is the launchpad's repository. */
export async function isLaunchpad(env: AdwEnv): Promise<boolean> {
  const url = await remoteUrl(env.run.git, remoteOf(env));
  return url !== undefined && LAUNCHPAD_REPO.test(url);
}

async function git(env: AdwEnv, args: string[], what: string): Promise<string> {
  const r = await env.run.git.run(args);
  if (r.code !== 0) {
    throw new BlockedError(`${what}: ${(r.stderr.trim() || r.stdout.trim()).slice(-600)}`);
  }
  return r.stdout.trim();
}

/**
 * Checks out the run's aos/* branch. Undefined outside launchpad (no phase runs; a `--branch`
 * there is ignored: the Kanban passes its card's branch to every run that may push one), unless
 * `required` (lp_change, lp_deps: they exist to produce a branch for review).
 */
export async function openBranch(
  env: AdwEnv,
  input: AdwInput,
  opts: { required?: boolean } = {},
): Promise<WorkBranch | undefined> {
  const { run } = env;
  if (!(await isLaunchpad(env))) {
    if (opts.required) {
      throw new BlockedError(
        `this run pushes an aos/* branch for review, and ${run.workspace} is not a clone of the launchpad's repository (remote ${remoteOf(env)})`,
      );
    }
    return undefined;
  }
  const branch = input.branch ?? `aos/${run.adwId}`;
  if (!RELEASE_BRANCH.test(branch)) {
    throw new BlockedError(`--branch must be an aos/* branch, not ${branch}`);
  }
  const remote = remoteOf(env);
  return run.phase(
    {
      name: "branch",
      kind: "code",
      owner: GIT_OWNER,
      description: `Work on ${branch}, cut from ${PRODUCTION}, so the change reaches production only once approved`,
    },
    async (ph) => {
      const tracking = `refs/remotes/${remote}/${PRODUCTION}`;
      await git(env, ["fetch", "-q", remote, `+refs/heads/${PRODUCTION}:${tracking}`], "git fetch");
      const base = await rev(run.git, tracking);
      if (!base) throw new BlockedError(`${remote} has no ${PRODUCTION} branch`);
      const previous = (await run.git.run(["branch", "--show-current"])).stdout.trim();
      let from: string;
      if (await refExists(run.git, `refs/heads/${branch}`)) {
        from = "the existing local branch";
        await git(env, ["checkout", "-q", branch], `git checkout ${branch}`);
      } else if (await remoteBranchSha(run.git, remote, branch)) {
        from = `${remote}'s ${branch}`;
        const remoteRef = `refs/remotes/${remote}/${branch}`;
        await git(env, ["fetch", "-q", remote, `+refs/heads/${branch}:${remoteRef}`], "git fetch");
        await git(env, ["checkout", "-q", "-b", branch, remoteRef], `git checkout ${branch}`);
      } else {
        from = `${PRODUCTION} @ ${base.slice(0, 7)}`;
        await git(env, ["checkout", "-q", "-b", branch, tracking], `git checkout -b ${branch}`);
      }
      ph.log({ branch, from, base });
      ph.phase.summary = `${branch} from ${from}`;
      return { branch, remote, base, previous };
    },
  );
}

/** Pushes the verified work to its aos/* branch, moving it only from the sha it had. */
export function pushWork(env: AdwEnv, work: WorkBranch): Promise<string> {
  const { run } = env;
  return run.phase(
    {
      name: "push",
      kind: "code",
      owner: GIT_OWNER,
      description: `Push ${work.branch} for review: approved, it goes to production through lp_release`,
    },
    async (ph) => {
      const head = await rev(run.git, "HEAD");
      if (!head) throw new Error("HEAD does not resolve");
      const expect = await remoteBranchSha(run.git, work.remote, work.branch);
      await pushBranch(run.git, {
        remote: work.remote,
        source: "HEAD",
        branch: work.branch,
        allowed: RELEASE_BRANCH,
        expect,
      });
      ph.log({ branch: work.branch, head });
      ph.phase.summary = `${work.branch} @ ${head.slice(0, 7)}`;
      return head;
    },
  );
}

/** What the engineer is told once the branch is pushed */
export function reviewNote(work: WorkBranch, head: string): string {
  return `Pushed to \`${work.branch}\` (${head.slice(0, 7)}): GitHub Actions builds it now. Approve it on the card ("Aprovar e publicar") to put it in production with lp_release.`;
}

/**
 * For a run that committed nothing (a report): back to the branch checked out before it, and the
 * aos/* branch deleted when it holds nothing of its own and was never pushed.
 */
export async function leaveBranch(env: AdwEnv, work: WorkBranch): Promise<void> {
  const { run } = env;
  if (!work.previous || work.previous === work.branch) return;
  if ((await run.git.run(["checkout", "-q", work.previous])).code !== 0) return;
  const own = (
    await run.git.run(["rev-list", "--count", `${work.base}..${work.branch}`])
  ).stdout.trim();
  if (own === "0" && !(await remoteBranchSha(run.git, work.remote, work.branch))) {
    await run.git.run(["branch", "-D", work.branch]);
  }
}
