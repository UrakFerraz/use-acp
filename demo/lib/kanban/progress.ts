import type {
  FactoryEvent,
  FactoryPhase,
  FactoryRunSummary,
} from "../../../backend/src/contract.ts";
import { adwById, remainingPlanned } from "../../software-factory-acp/adw-catalog.ts";
import { adwIdOf } from "../factory-view.ts";
import type { RunBadge } from "./board.ts";

/** Everything a card shows beyond its own fields: its run's badge, progress and commits */
export interface CardView {
  badge: RunBadge | null;
  progress: RunProgress | null;
  commits: RunCommit[] | null;
}

/**
 * How far a card's factory run has got, for the card's progress bar: the stages that ended out of
 * every stage it has run or is certain to run (the catalog's remaining phases, as the factory's own
 * waterfall counts them), and the stage it is on.
 */
export interface RunProgress {
  done: number;
  total: number;
  /** 0..100 */
  percent: number;
  /** The stage running now, e.g. "build (builder)" */
  current: string | null;
  status: FactoryRunSummary["status"];
  /** The stage that failed, if one did */
  failed: string | null;
}

const ended = (phase: FactoryPhase) => phase.status === "success" || phase.status === "fail";

const stageName = (phase: Pick<FactoryPhase, "name" | "kind" | "owner">) =>
  phase.kind === "agent" && phase.owner ? `${phase.name} (${phase.owner})` : phase.name;

export function runProgress(run: FactoryRunSummary): RunProgress {
  const phases = [...run.phases].sort((a, b) => a.seq - b.seq);
  const planned = adwById(adwIdOf(run.adwName) ?? "")?.plannedPhases ?? [];
  const remaining =
    run.status === "running"
      ? remainingPlanned(
          planned,
          phases.map((phase) => phase.name),
        )
      : [];
  const done = phases.filter(ended).length;
  const total = Math.max(phases.length + remaining.length, 1);
  const running = phases.find((phase) => phase.status === "running");
  const failed = phases.find((phase) => phase.status === "fail");
  return {
    done,
    total,
    percent: run.status === "success" ? 100 : Math.round((done / total) * 100),
    current: running ? stageName(running) : null,
    status: run.status,
    failed: failed ? stageName(failed) : null,
  };
}

export interface RunCommit {
  sha: string;
  message: string;
}

/** The commits a run made: its git phases log `{ sha, message }` (adws/helpers.ts `commit`) */
export function runCommits(events: FactoryEvent[]): RunCommit[] {
  return events.flatMap((event) => {
    const { sha, message } = event.payload as { sha?: unknown; message?: unknown };
    return event.type === "log" && typeof sha === "string"
      ? [{ sha, message: typeof message === "string" ? message : "" }]
      : [];
  });
}
