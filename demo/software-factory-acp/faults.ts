import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Faults injected on purpose, to prove a run repairs itself: `--fault smoke:throw,verify:corrupt`.
 * Each fires once, the first time a phase of its stage starts, so only a real repair gets the
 * retry through. Only an ADW that declares `acceptsFaults` takes them (hello_world), so a real
 * run can never carry one by mistake.
 *
 * - `throw`: the stage fails before doing anything, as a recoverable error (a Strapi build error)
 * - `agent_fail`: the stage's agent answers, then its envelope counts as `status: "fail"`
 * - `corrupt`: before the stage runs, a file the run wrote is broken, so the checks find a real
 *   error to repair
 * - `reject`: a review stage's verdict turns into a block, so the revise path runs (a cheap
 *   reviewer approves a hello world on the first try)
 */
export const FAULT_KINDS = ["throw", "agent_fail", "corrupt", "reject"] as const;
export type FaultKind = (typeof FAULT_KINDS)[number];

export interface Fault {
  stage: string;
  kind: FaultKind;
}

export class FaultSpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FaultSpecError";
  }
}

/** `smoke:throw,verify:corrupt` -> faults; a bare stage means `throw` */
export function parseFaults(spec: string): Fault[] {
  return spec
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [stage, kind = "throw"] = part.split(":");
      if (!stage || !/^[a-z][a-z0-9_]*$/.test(stage)) {
        throw new FaultSpecError(`--fault: "${part}" names no stage`);
      }
      if (!(FAULT_KINDS as readonly string[]).includes(kind)) {
        throw new FaultSpecError(
          `--fault: "${kind}" isn't a fault kind (${FAULT_KINDS.join(", ")})`,
        );
      }
      return { stage, kind: kind as FaultKind };
    });
}

/**
 * A phase belongs to a stage when it is the stage itself, a numbered round (`verify_2`) or a
 * repair round's run of either (`verify_1_retry_1`): a fault still fires when an earlier failure
 * sent the run into recovery before the stage's first plain run.
 */
export function phaseOfStage(phaseName: string, stage: string): boolean {
  return new RegExp(`^${stage}(?:_\\d+)?(?:_retry_\\d+)?$`).test(phaseName);
}

/** The run's pending faults: each one is taken by the first phase of its stage. */
export class FaultPlan {
  #pending: Fault[];

  constructor(faults: Fault[]) {
    this.#pending = [...faults];
  }

  get pending(): readonly Fault[] {
    return this.#pending;
  }

  take(phaseName: string): Fault | undefined {
    const index = this.#pending.findIndex((f) => phaseOfStage(phaseName, f.stage));
    if (index === -1) return undefined;
    const [fault] = this.#pending.splice(index, 1);
    return fault;
  }
}

/** The marker `corrupt` appends: a syntax error in any language the checks read */
export const CORRUPTION = "\n<<<<<<< injected fault: this line breaks the file >>>>>>>\n";

/** Breaks the first of `paths` (relative to the workspace) that exists; returns it */
export function corruptOne(workspace: string, paths: readonly string[]): string | undefined {
  const target = paths.find((p) => existsSync(join(workspace, p)));
  if (target) appendFileSync(join(workspace, target), CORRUPTION);
  return target;
}
