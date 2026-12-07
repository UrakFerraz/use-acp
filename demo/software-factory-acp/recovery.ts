import { MAX_RECOVERIES } from "./adw-catalog.ts";
import { BlockedError } from "./errors.ts";
import { PermissionBreach } from "./permissions.ts";
import { CancelledError, type Run } from "./runner.ts";

/**
 * Keeps a run going through failures code can fix. A stage that fails goes back into the
 * development loop (repair -> verify -> review -> revise, which the ADW supplies) and runs again,
 * in the same run, until it passes or the rounds run out. Only failures nothing in the run can
 * change stop it at once: the user cancelled, a permission was breached, or the environment is
 * wrong (BlockedError: a dev server down, memory short, a bridge not running).
 */

/**
 * A failure the run can repair: a code stage found the work broken (Strapi never loaded the
 * schema, the smoke test printed the wrong thing). Throw it instead of BlockedError when the
 * fix is in the code, not in the user's environment.
 */
export class RecoverableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecoverableError";
  }
}

/** The rounds ran out with the stage still failing */
export class RecoveryExhaustedError extends Error {
  constructor(
    readonly stage: string,
    readonly rounds: number,
    readonly last: string,
  ) {
    super(`${stage} still failed after ${rounds} repair round(s): ${last}`);
    this.name = "RecoveryExhaustedError";
  }
}

/**
 * - `hard`: stop now (cancelled, permission breach, the environment is wrong)
 * - `infra`: an agent's connection died; a fresh member and the same stage again, no repair
 * - `work`: the work is wrong (an agent's `fail`, a gate, a check, a timeout); repair it
 */
export type FailureKind = "hard" | "infra" | "work";

const CONNECTION_LOST =
  /ACP connection closed|connection (?:closed|reset)|socket hang up|ECONNRESET/i;

export function classifyFailure(error: unknown, signal?: AbortSignal): FailureKind {
  if (signal?.aborted) return "hard";
  if (
    error instanceof CancelledError ||
    error instanceof PermissionBreach ||
    error instanceof BlockedError
  ) {
    return "hard";
  }
  const message = error instanceof Error ? error.message : String(error);
  return CONNECTION_LOST.test(message) ? "infra" : "work";
}

export const failureText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export interface RecoverOptions<T> {
  /** The stage's name: for the summary when it gives up */
  stage: string;
  /** The stage itself. `round` is 0 the first time; name the retry's phase after it. */
  attempt(round: number): Promise<T>;
  /**
   * The development loop between attempts: repair what `failure` names, then whatever checks
   * and review the ADW holds the work to. Its own failures count as the round's failure.
   */
  repair(failure: string, round: number): Promise<void>;
  /** Rounds of repair before giving up (MAX_RECOVERIES) */
  max?: number;
}

/**
 * Runs a stage until it passes: on a `work` failure, `repair` then the stage again; on an `infra`
 * one, a fresh member for the agent whose phase died and the stage again. Every failed phase on
 * the way is marked `recovered` once the stage passes, so the run still ends green.
 */
export async function recover<T>(run: Run, opts: RecoverOptions<T>): Promise<T> {
  const max = opts.max ?? MAX_RECOVERIES;
  const fromSeq = run.nextSeq;
  let failure: unknown;
  let kind: FailureKind | undefined;
  for (let round = 0; round <= max; round++) {
    try {
      const result = await run.recovering(async () => {
        if (round > 0 && kind === "work") await opts.repair(failureText(failure), round);
        return opts.attempt(round);
      });
      const healed = run.markRecovered(fromSeq);
      if (healed.length > 0) {
        run.tracer.event({
          type: "log",
          phase_id: null,
          name: "recovered",
          payload: { stage: opts.stage, rounds: round, phases: healed.map((p) => p.params.name) },
        });
      }
      return result;
    } catch (error) {
      kind = classifyFailure(error, run.signal);
      if (kind === "hard") throw error;
      failure = error;
      if (kind === "infra") {
        const died = [...run.phases].reverse().find((p) => p.status === "fail");
        if (died?.params.kind === "agent") run.resetMember(died.params.owner);
      }
    }
  }
  throw new RecoveryExhaustedError(opts.stage, max, failureText(failure));
}
