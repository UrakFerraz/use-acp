import {
  ACTIVE_RUN_STATES,
  isLive,
  type KanbanAdwId,
  type KanbanCard,
  type KanbanColumn,
  type RunState,
  type WorkerStateBody,
} from "./contract.ts";

/** A refusal the caller can act on: its status and code go out as-is */
export class KanbanError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "KanbanError";
    this.status = status;
    this.code = code;
  }
}

export const notFound = (message: string) => new KanbanError(404, "not_found", message);
export const conflict = (code: string, message: string) => new KanbanError(409, code, message);

/** Columns a transition may write, beyond column_id/position which the caller sets */
export type CardPatch = Partial<
  Pick<
    KanbanCard,
    | "run_state"
    | "chosen_adw"
    | "choice_reason"
    | "acp_session_id"
    | "adw_run_id"
    | "error"
    | "claimed_by"
    | "claimed_at"
    | "requested_at"
    | "retry_at"
    | "started_at"
    | "finished_at"
    | "branch"
    | "run_adw"
    | "release_sha"
    | "release_from"
    | "release_base"
    | "release_url"
    | "released_at"
    | "reverted_at"
  >
> & {
  column_id?: KanbanColumn;
  /** A position in the column, or "end": after its last card */
  position?: number | "end";
};

export interface Transition {
  patch: CardPatch;
  /** activity log lines, as [kind, text] */
  activity: Array<[string, string]>;
}

export const COLUMN_NAMES: Record<KanbanColumn, string> = {
  backlog: "Backlog",
  in_progress: "In Progress",
  review: "Review",
  done: "Done",
};

const isActive = (state: RunState) => ACTIVE_RUN_STATES.includes(state);

/** Everything a fresh run starts without */
function freshRun(now: string): CardPatch {
  return {
    run_state: "pending",
    chosen_adw: null,
    choice_reason: null,
    acp_session_id: null,
    adw_run_id: null,
    error: null,
    claimed_by: null,
    claimed_at: null,
    requested_at: now,
    retry_at: null,
    started_at: null,
    finished_at: null,
  };
}

/**
 * What moving a card to `to` does to its run:
 *  - into In Progress: a new run is requested (pending), whatever the last one did;
 *  - out of In Progress before the worker took it (pending, queued): the request is dropped;
 *  - out of In Progress while choosing or running: the worker is asked to cancel;
 *  - every other move (Review → Done, Done → Backlog, ...) only moves the card.
 */
export function moveTransition(card: KanbanCard, to: KanbanColumn, now: string): Transition {
  const from = card.column_id;
  if (from === to) return { patch: {}, activity: [] };
  const moved: [string, string] = [
    "move",
    `moved from ${COLUMN_NAMES[from]} to ${COLUMN_NAMES[to]}`,
  ];

  if (to === "in_progress") {
    if (card.run_state === "cancelling") {
      throw conflict("still_cancelling", "This card's last run is still being cancelled");
    }
    if (isActive(card.run_state)) return { patch: {}, activity: [moved] };
    return {
      patch: { ...freshRun(now), run_adw: null },
      activity: [moved, ["run", "run requested"]],
    };
  }

  if (card.run_state === "pending" || card.run_state === "queued") {
    return {
      patch: { run_state: "idle", requested_at: null, retry_at: null },
      activity: [moved, ["run", "run request withdrawn"]],
    };
  }
  if (card.run_state === "choosing" || card.run_state === "running") {
    return {
      patch: { run_state: "cancelling" },
      activity: [moved, ["run", "cancelling the run"]],
    };
  }
  return { patch: {}, activity: [moved] };
}

/**
 * Retry: a failed or cancelled card goes back to In Progress with a fresh run request. Given an
 * ADW, the card keeps it as its override from then on (the "Pick ADW" fix for a card the chooser
 * couldn't route): that is the one way to set the override outside Backlog.
 */
export function retryTransition(
  card: KanbanCard,
  now: string,
  adwOverride?: KanbanAdwId,
): Transition & { patch: CardPatch & { adw_override?: KanbanAdwId } } {
  if (card.run_state !== "failed" && card.run_state !== "cancelled") {
    throw conflict("not_retryable", `A ${card.run_state} card can't be retried`);
  }
  const patch: CardPatch & { adw_override?: KanbanAdwId } = freshRun(now);
  const activity: Array<[string, string]> = [["run", "retry requested"]];
  if (adwOverride) patch.run_adw = null;
  if (adwOverride && adwOverride !== card.adw_override) {
    patch.adw_override = adwOverride;
    activity.push(["adw", `ADW set to ${adwOverride} for the retry`]);
  }
  if (card.column_id !== "in_progress") {
    patch.column_id = "in_progress";
    patch.position = "end";
    activity.unshift([
      "move",
      `moved from ${COLUMN_NAMES[card.column_id]} to ${COLUMN_NAMES.in_progress}`,
    ]);
  }
  return { patch, activity };
}

const short = (sha: string | null) => (sha ?? "").slice(0, 7);

/** Queues a run of a fixed ADW for the card, moving it to In Progress */
function actionRun(card: KanbanCard, now: string, adw: KanbanAdwId): CardPatch {
  return {
    ...freshRun(now),
    run_adw: adw,
    ...(card.column_id === "in_progress"
      ? {}
      : { column_id: "in_progress" as const, position: "end" as const }),
  };
}

/**
 * "Aprovar e publicar": a card whose run pushed a launchpad branch, in Review, queues lp_release
 * for that branch. Again after a revert, to put the same work back.
 */
export function releaseTransition(card: KanbanCard, now: string): Transition {
  if (isActive(card.run_state)) throw conflict("run_active", "The card already has a run");
  if (!card.branch) {
    throw conflict("no_branch", "No launchpad branch to publish: no run of this card pushed one");
  }
  if (card.column_id !== "review") {
    throw conflict("not_in_review", "Only a card in Review can be approved and published");
  }
  if (isLive(card)) throw conflict("already_live", "This card's work is already in production");
  return {
    patch: actionRun(card, now, "lp_release"),
    activity: [
      ["move", `moved from ${COLUMN_NAMES[card.column_id]} to ${COLUMN_NAMES.in_progress}`],
      ["release", `approved: publishing ${card.branch}`],
    ],
  };
}

/** "Reverter": a card whose release is live queues lp_revert for it */
export function revertTransition(card: KanbanCard, now: string): Transition {
  if (isActive(card.run_state)) throw conflict("run_active", "The card already has a run");
  if (!isLive(card)) throw conflict("not_live", "This card has no release in production to undo");
  return {
    patch: actionRun(card, now, "lp_revert"),
    activity: [
      ["move", `moved from ${COLUMN_NAMES[card.column_id]} to ${COLUMN_NAMES.in_progress}`],
      ["release", `revert requested: ${short(card.release_sha)}`],
    ],
  };
}

/** Edits a card refuses: its folder while a run holds it, its ADW override outside Backlog */
export function checkEdit(card: KanbanCard, fields: { folder?: unknown; adw_override?: unknown }) {
  if (fields.folder !== undefined && fields.folder !== card.folder && isActive(card.run_state)) {
    throw conflict("run_active", "The folder can't change while the card has a run");
  }
  if (
    fields.adw_override !== undefined &&
    fields.adw_override !== card.adw_override &&
    card.column_id !== "backlog"
  ) {
    throw conflict("override_backlog_only", "The ADW override can only be set in Backlog");
  }
}

export function checkDelete(card: KanbanCard) {
  if (
    card.run_state === "choosing" ||
    card.run_state === "running" ||
    card.run_state === "cancelling"
  ) {
    throw conflict("run_active", "Cancel the run (move the card out of In Progress) first");
  }
}

const WORKER_HELD: readonly RunState[] = ["choosing", "running", "cancelling"];

/**
 * What a worker's report does. Only the worker that claimed the card may report, and only while
 * the card is choosing, running or cancelling. While cancelling, `running` keeps the card
 * cancelling (it only records the session), and `queued` ends it as cancelled: nobody wants it
 * any more.
 */
export function workerTransition(card: KanbanCard, body: WorkerStateBody, now: string): Transition {
  if (card.claimed_by !== body.worker_id) {
    throw conflict("not_claimed", "This card isn't claimed by that worker");
  }
  if (!WORKER_HELD.includes(card.run_state)) {
    throw conflict("not_held", `A ${card.run_state} card takes no worker reports`);
  }

  const patch: CardPatch = {};
  const activity: Array<[string, string]> = [];
  if (body.chosen_adw !== undefined && body.chosen_adw !== card.chosen_adw) {
    patch.chosen_adw = body.chosen_adw;
    activity.push([
      "adw",
      `ADW ${body.chosen_adw}${body.choice_reason ? `: ${body.choice_reason}` : ""}`,
    ]);
  }
  if (body.choice_reason !== undefined) patch.choice_reason = body.choice_reason;
  if (body.acp_session_id !== undefined) patch.acp_session_id = body.acp_session_id;
  if (body.adw_run_id !== undefined) patch.adw_run_id = body.adw_run_id;
  if (body.adw_run_id && body.adw_run_id !== card.adw_run_id) {
    activity.push(["run", `factory run ${body.adw_run_id}`]);
  }

  const cancelling = card.run_state === "cancelling";
  switch (body.run_state) {
    case "running":
      if (!cancelling) {
        patch.run_state = "running";
        if (card.run_state !== "running") {
          patch.started_at = now;
          // the factory's run id gets its own line, whenever the worker first reports it
          activity.push(["run", "run started"]);
        }
      }
      break;
    case "queued":
      if (cancelling) {
        Object.assign(patch, { run_state: "cancelled", finished_at: now });
        activity.push(["run", "run cancelled before it started"]);
      } else {
        Object.assign(patch, {
          run_state: "queued",
          claimed_by: null,
          claimed_at: null,
          retry_at: new Date(Date.parse(now) + (body.retry_after_ms ?? 30_000)).toISOString(),
        });
        activity.push(["run", `folder busy, queued${body.error ? `: ${body.error}` : ""}`]);
      }
      break;
    case "succeeded": {
      Object.assign(patch, {
        run_state: "succeeded",
        finished_at: now,
        error: null,
        run_adw: null,
      });
      activity.push(["run", "run succeeded"]);
      // a release goes to Done; a revert, or a branch to approve, to Review
      let to: KanbanColumn = "review";
      if (body.branch && body.branch !== card.branch) {
        patch.branch = body.branch;
        activity.push(["release", `branch ${body.branch} pushed, to approve`]);
      }
      if (body.released) {
        Object.assign(patch, {
          release_sha: body.released.sha,
          release_from: body.released.from,
          release_base: body.released.base,
          release_url: body.released.url,
          released_at: now,
          reverted_at: null,
        });
        activity.push([
          "release",
          `in production: ${short(body.released.sha)} at ${body.released.url}`,
        ]);
        to = "done";
      }
      if (body.reverted) {
        patch.reverted_at = now;
        activity.push([
          "release",
          `release ${short(body.reverted.from)} undone: production back at ${short(body.reverted.to)}`,
        ]);
      }
      if (card.column_id === "in_progress") {
        patch.column_id = to;
        patch.position = "end";
        activity.push(["move", `moved from ${COLUMN_NAMES.in_progress} to ${COLUMN_NAMES[to]}`]);
      }
      break;
    }
    case "failed":
      Object.assign(patch, { run_state: "failed", finished_at: now, error: body.error ?? null });
      activity.push(["run", `run failed${body.error ? `: ${body.error}` : ""}`]);
      break;
    case "cancelled":
      Object.assign(patch, { run_state: "cancelled", finished_at: now });
      activity.push(["run", "run cancelled"]);
      break;
  }
  return { patch, activity };
}

/**
 * Ends a card whose worker went silent (no call to /kanban/worker/* for a while: the machine
 * rebooted, the process was killed). The factory process went down with the worker's connection,
 * so a run it held is over: cancelling becomes cancelled, choosing/running becomes failed. Null when
 * the card is no longer that worker's to end. `claimed_by` stays, to show whose run it was; a late
 * report from that worker is then refused as not_held.
 */
export function expireTransition(
  card: KanbanCard,
  worker: { id: string; lastSeen: string | null },
  now: string,
): Transition | null {
  if (card.claimed_by !== worker.id || !WORKER_HELD.includes(card.run_state)) return null;
  const seen = worker.lastSeen ? `last seen ${worker.lastSeen}` : "never seen since it claimed";
  if (card.run_state === "cancelling") {
    return {
      patch: { run_state: "cancelled", finished_at: now },
      activity: [["run", `worker ${worker.id} stopped reporting (${seen}), run cancelled`]],
    };
  }
  const error = `the kanban worker ${worker.id} stopped reporting (${seen}), which ended the run -- retry the card`;
  return {
    patch: { run_state: "failed", finished_at: now, error },
    activity: [["run", `run failed: ${error}`]],
  };
}
