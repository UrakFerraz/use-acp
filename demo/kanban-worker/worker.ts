import type { FactoryRunDetail } from "../../backend/src/contract.ts";
import type {
  KanbanAdwId,
  KanbanCard,
  WorkerStateBody,
} from "../../backend/src/kanban/contract.ts";
import { type WorkerApi, WorkerApiError } from "./api.ts";
import { type AdwChooser, choiceReason } from "./chooser.ts";
import type { FactoryRunHandle, FactoryRunner, FactoryTurnEnd } from "./factory-client.ts";
import { adwForCard, isWorkspaceBusy } from "./request.ts";

export type Report = Omit<WorkerStateBody, "worker_id">;

export interface KanbanWorkerOptions {
  api: WorkerApi;
  runner: FactoryRunner;
  /** Picks the ADW for a card that has no override; without one, such a card fails */
  chooser?: AdwChooser;
  /** How many cards run at once (in different folders: a folder runs one at a time anyway) */
  maxParallel?: number;
  /** Whether the factory hub answers; nothing is claimed while it doesn't */
  factoryReachable?: () => Promise<boolean>;
  /** How long a card waits after "workspace busy" before it may be claimed again */
  busyRetryMs?: number;
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

interface Job {
  card: KanbanCard;
  handle?: FactoryRunHandle;
  /** The card was moved out of In Progress: cancel as soon as there is a run to cancel */
  cancelRequested: boolean;
  /** Settles when the job is done reporting */
  finished: Promise<void>;
  /** The "run started" report, so the final one never overtakes it */
  started?: Promise<void>;
}

/**
 * Turns a finished factory turn, and the run's record if there is one, into the card's final
 * report. The record decides: the chat's stop reason says only whether the turn was cancelled.
 */
export function outcomeReport(end: FactoryTurnEnd, run: FactoryRunDetail | null): Report {
  if (end.kind === "error") {
    return isWorkspaceBusy(end.message)
      ? { run_state: "queued", error: end.message }
      : { run_state: "failed", error: end.message };
  }
  if (run && run.status !== "running") {
    if (run.status === "success") return { run_state: "succeeded" };
    if (run.status === "cancelled") return { run_state: "cancelled" };
    return { run_state: "failed", error: run.error ?? end.summary ?? "the factory run failed" };
  }
  if (end.stopReason === "cancelled") return { run_state: "cancelled" };
  // No record (the backend was down when the factory traced): its closing line says how it went
  if (end.summary?.startsWith("✅")) return { run_state: "succeeded" };
  if (end.summary?.startsWith("⏹")) return { run_state: "cancelled" };
  if (!end.adwRunId) {
    return {
      run_state: "failed",
      error: end.summary ?? "the factory ended without starting a run",
    };
  }
  return { run_state: "failed", error: end.summary ?? "the factory run did not succeed" };
}

/**
 * Where a card this worker held before it restarted stands now. Its factory run went down with
 * the old connection (the hub ends a connection's factory process when it closes), so a run the
 * record still calls running is reported as interrupted, and a card that never started goes back
 * in the queue.
 */
export function recoveryReport(card: KanbanCard, run: FactoryRunDetail | null): Report {
  if (card.run_state === "cancelling" && (!run || run.status === "running")) {
    return { run_state: "cancelled" };
  }
  if (run?.status === "cancelled") {
    // nobody asked: the run ended because the worker's connection, and so its factory, went away
    return {
      run_state: "failed",
      error: `the kanban worker stopped during the run (${run.error ?? "cancelled"}) -- retry the card`,
    };
  }
  if (run && run.status !== "running") {
    return outcomeReport(
      { kind: "finished", stopReason: "end_turn", adwRunId: run.adwId, summary: null },
      run,
    );
  }
  if (!card.adw_run_id) return { run_state: "queued", retry_after_ms: 0 };
  return {
    run_state: "failed",
    error: "the kanban worker restarted during the run, which ended it -- retry the card",
  };
}

/** About a minute of retries before a report is given up on */
const REPORT_ATTEMPTS = 15;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Claims cards moved to In Progress and runs each on the Software Factory, reporting every step
 * to the backend. `tick()` does one round: cancels first, then claims while there is room. The
 * CLI calls it on a timer; tests call it directly.
 */
export class KanbanWorker {
  readonly #api: WorkerApi;
  readonly #runner: FactoryRunner;
  readonly #chooser: AdwChooser | undefined;
  readonly #max: number;
  readonly #reachable: () => Promise<boolean>;
  readonly #busyRetryMs: number;
  readonly #log: (line: string) => void;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #jobs = new Map<string, Job>();
  #factoryDown = false;

  constructor(options: KanbanWorkerOptions) {
    this.#api = options.api;
    this.#runner = options.runner;
    this.#chooser = options.chooser;
    this.#max = options.maxParallel ?? 3;
    this.#reachable = options.factoryReachable ?? (async () => true);
    this.#busyRetryMs = options.busyRetryMs ?? 30_000;
    this.#log = options.log ?? (() => {});
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Cards running in this process */
  get running(): string[] {
    return [...this.#jobs.keys()];
  }

  /** Settles cards held by an earlier run of this worker (same worker id). Call once, at start. */
  async recover(): Promise<void> {
    for (const card of await this.#api.held()) {
      if (this.#jobs.has(card.id)) continue;
      let run: FactoryRunDetail | null = null;
      if (card.adw_run_id) run = await this.#api.factoryRun(card.adw_run_id).catch(() => null);
      const report = recoveryReport(card, run);
      this.#log(`recovered "${card.title}": ${report.run_state}`);
      await this.#report(card, report);
    }
  }

  async tick(): Promise<void> {
    await this.#handleCancels();
    if (this.#jobs.size >= this.#max) return;
    if (!(await this.#reachable())) {
      if (!this.#factoryDown)
        this.#log("the Software Factory hub doesn't answer; not claiming cards");
      this.#factoryDown = true;
      return;
    }
    if (this.#factoryDown) this.#log("the Software Factory hub is back");
    this.#factoryDown = false;
    while (this.#jobs.size < this.#max) {
      const card = await this.#api.claim();
      if (!card) return;
      this.#start(card);
    }
  }

  /** Waits for every running card to finish reporting (tests, shutdown) */
  async idle(): Promise<void> {
    await Promise.all([...this.#jobs.values()].map((job) => job.finished));
  }

  /** Cancels every running card and waits for their reports, for a clean shutdown */
  async stop(): Promise<void> {
    for (const job of this.#jobs.values()) {
      job.cancelRequested = true;
      await job.handle?.cancel();
    }
    await this.idle();
  }

  async #handleCancels(): Promise<void> {
    for (const card of await this.#api.cancels()) {
      const job = this.#jobs.get(card.id);
      if (!job) {
        // nothing of ours is running it (an earlier worker process, a card never started)
        await this.#report(card, { run_state: "cancelled" });
        continue;
      }
      if (job.cancelRequested) continue;
      job.cancelRequested = true;
      this.#log(`cancelling "${card.title}"`);
      await job.handle?.cancel();
    }
  }

  #start(card: KanbanCard): void {
    const job: Job = { card, cancelRequested: false, finished: Promise.resolve() };
    this.#jobs.set(card.id, job);
    job.finished = this.#run(job)
      .catch((error) => this.#log(`"${card.title}": ${message(error)}`))
      .finally(() => this.#jobs.delete(card.id));
  }

  async #run(job: Job): Promise<void> {
    const { card } = job;
    const picked = await this.#pick(card);
    if (!picked) return;
    const { adw, reason } = picked;
    if (job.cancelRequested) {
      // moved out of In Progress while the ADW was being chosen: nothing ran, nothing to stop
      await this.#report(card, { run_state: "cancelled" });
      return;
    }
    this.#log(`"${card.title}": running ${adw} in ${card.folder}`);
    await this.#report(card, { run_state: "running", chosen_adw: adw, choice_reason: reason });

    const handle = this.#runner.start(card, adw, {
      onStarted: ({ acpSessionId, adwRunId }) => {
        this.#log(`"${card.title}": factory run ${adwRunId}`);
        job.started = this.#report(card, {
          run_state: "running",
          acp_session_id: acpSessionId,
          adw_run_id: adwRunId,
        });
      },
    });
    job.handle = handle;
    if (job.cancelRequested) await handle.cancel();

    const end = await handle.done;
    await job.started;
    const run = end.adwRunId ? await this.#settledRun(end.adwRunId) : null;
    const report = outcomeReport(end, run);
    if (report.run_state === "queued") report.retry_after_ms = this.#busyRetryMs;
    if (report.run_state === "succeeded" && end.kind === "finished" && end.outputs) {
      Object.assign(report, end.outputs);
    }
    this.#log(`"${card.title}": ${report.run_state}${report.error ? ` (${report.error})` : ""}`);
    await this.#report(card, report);
  }

  /**
   * The ADW the card runs and why: its override, or the chooser's pick. Null when there is none to
   * run, after reporting the card failed: the chooser never silently falls back to a default.
   */
  async #pick(card: KanbanCard): Promise<{ adw: KanbanAdwId; reason: string } | null> {
    const override = adwForCard(card);
    if (card.run_adw === "lp_release") return { adw: "lp_release", reason: "approved on the card" };
    if (card.run_adw === "lp_revert")
      return { adw: "lp_revert", reason: "revert asked on the card" };
    if (override) return { adw: override, reason: "set on the card" };
    if (!this.#chooser) {
      await this.#report(card, {
        run_state: "failed",
        error: "No ADW to run: pick one on the card (this worker has no ADW chooser)",
      });
      return null;
    }
    this.#log(`"${card.title}": choosing an ADW`);
    try {
      const choice = await this.#chooser.choose(card);
      this.#log(`"${card.title}": chose ${choice.adw} (${choice.confidence}): ${choice.reason}`);
      return { adw: choice.adw, reason: choiceReason(choice) };
    } catch (error) {
      await this.#report(card, {
        run_state: "failed",
        error: `Couldn't choose an ADW: ${message(error)}. Pick one on the card and retry.`,
      });
      return null;
    }
  }

  /** The run's record once the factory's tracer has flushed its final status */
  async #settledRun(adwRunId: string): Promise<FactoryRunDetail | null> {
    let run: FactoryRunDetail | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      run = await this.#api.factoryRun(adwRunId).catch(() => null);
      if (run && run.status !== "running") return run;
      await this.#sleep(500);
    }
    return run;
  }

  /**
   * Sends a report, retrying while the backend can't be reached or errors (a restart, a reload):
   * a lost final report would leave the card "running" with nothing running it. A refusal (4xx)
   * is final: the card moved on without us (deleted, claimed elsewhere), nothing to undo.
   */
  async #report(card: KanbanCard, report: Report): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.#api.report(card.id, report);
        return;
      } catch (error) {
        const refused = error instanceof WorkerApiError && error.status < 500;
        if (refused || attempt >= REPORT_ATTEMPTS) {
          this.#log(`"${card.title}": couldn't report ${report.run_state}: ${message(error)}`);
          return;
        }
        await this.#sleep(Math.min(1000 * attempt, 5000));
      }
    }
  }
}
