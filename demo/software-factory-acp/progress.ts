import type { PlanEntry, SessionUpdate, ToolKind } from "@agentclientprotocol/sdk";
import { fmtCost, fmtDuration, fmtTokens } from "../lib/factory-format.ts";
import { FACTORY_META_KEY } from "../lib/factory-meta.ts";
import { TEAMMATE_META_KEY } from "../lib/teammates.ts";
import { TIMING_META_KEY } from "../lib/timing-meta.ts";
import { type PlannedPhase, remainingPlanned } from "./adw-catalog.ts";

/** One phase's outcome, as tracked while a run executes -- enough to render its plan entry. */
export interface PhaseOutcome {
  name: string;
  kind: PlannedPhase["kind"];
  status: "running" | "success" | "fail";
  error?: string | null;
}

function entry(name: string, kind: PlannedPhase["kind"], status: PlanEntry["status"]): PlanEntry {
  return { content: name, priority: kind === "engineer" ? "low" : "medium", status };
}

/**
 * The run as an ACP plan: every phase that ran, in order, then what is still to come (the
 * catalog's certain phases after the last one that ran). PlanEntryStatus has no "failed", so a
 * failed phase renders as `completed` with `[failed: ...]` appended.
 */
export function planEntries(planned: PlannedPhase[], actual: PhaseOutcome[]): PlanEntry[] {
  const ran = actual.map((outcome) => {
    if (outcome.status === "running") return entry(outcome.name, outcome.kind, "in_progress");
    const done = entry(outcome.name, outcome.kind, "completed");
    if (outcome.status === "fail") {
      done.content += outcome.error ? ` [failed: ${outcome.error}]` : " [failed]";
    }
    return done;
  });
  const upcoming = remainingPlanned(
    planned,
    actual.map((o) => o.name),
  ).map((phase) => entry(phase.name, phase.kind, "pending"));
  return [...ran, ...upcoming];
}

export interface ToolCallPhase {
  phaseId: string;
  name: string;
  kind: PlannedPhase["kind"];
  owner?: PlannedPhase["owner"];
}

/** Maps a phase's kind/owner to the ToolKind icon the client renders for its tool_call. */
function toolKindFor(phase: ToolCallPhase): ToolKind {
  if (phase.kind === "code") return "execute";
  if (phase.kind === "engineer") return "other";
  if (phase.owner === "builder") return "edit";
  return "think";
}

/** The card's name: `build (builder)` for an agent phase, the bare phase name otherwise. */
export function stageLabel(phase: { name: string; kind: string; owner?: string | null }): string {
  return phase.kind === "agent" && phase.owner ? `${phase.name} (${phase.owner})` : phase.name;
}

const stageCallId = (adwId: string, phaseId: string) => `${adwId}:${phaseId}`;

/**
 * The opening `tool_call` update for one phase, so the timeline shows a card per phase (in
 * addition to the run-level plan). `_meta[TEAMMATE_META_KEY]` keys the teammates panel entry by
 * phaseId (not just role), so `plan`, `build`, `fix_1` etc. each get their own panel card even
 * when they share an agent.
 */
export function phaseToolCall(adwId: string, phase: ToolCallPhase): SessionUpdate {
  const label = stageLabel(phase);
  return {
    sessionUpdate: "tool_call",
    toolCallId: stageCallId(adwId, phase.phaseId),
    title: label,
    kind: toolKindFor(phase),
    status: "in_progress",
    _meta: {
      [TEAMMATE_META_KEY]: { memberId: phase.phaseId, memberName: label },
      [FACTORY_META_KEY]: { adwId, phaseId: phase.phaseId },
    },
  };
}

export interface StageUpdateOptions {
  status: "in_progress" | "completed" | "failed";
  /** The one line an in-progress card shows: a tool, a gate retry, a verdict */
  activity?: string;
  /** How it ended, for a failed stage that wasn't the work's fault */
  outcome?: "cancelled" | "blocked";
  /** The one line filed as the card's answer when it ends */
  summary?: string;
  attempt?: number;
  retries?: number;
  durationMs?: number;
}

/**
 * Every later `tool_call_update` for a phase. It always carries BOTH metas: the teammates panel
 * only reads updates tagged with its own, so an update with the factory meta alone (as the
 * closing one used to be) left a finished stage's card "working" forever.
 */
export function stageUpdate(
  adwId: string,
  phase: ToolCallPhase & { attempt?: number; retries?: number },
  options: StageUpdateOptions,
): SessionUpdate {
  const terminal = options.status !== "in_progress";
  const attempt = options.attempt ?? phase.attempt;
  const retries = options.retries ?? phase.retries;
  return {
    sessionUpdate: "tool_call_update",
    toolCallId: stageCallId(adwId, phase.phaseId),
    status: options.status,
    ...(terminal && options.summary
      ? { content: [{ type: "content", content: { type: "text", text: options.summary } }] }
      : {}),
    _meta: {
      [TEAMMATE_META_KEY]: {
        memberId: phase.phaseId,
        memberName: stageLabel(phase),
        ...(options.activity && !terminal ? { tool: options.activity } : {}),
        ...(options.outcome ? { outcome: options.outcome } : {}),
        ...(attempt !== undefined ? { attempt } : {}),
        ...(retries ? { retries } : {}),
      },
      [FACTORY_META_KEY]: {
        adwId,
        phaseId: phase.phaseId,
        ...(attempt !== undefined ? { attempt } : {}),
        passed: options.status === "completed",
      },
      ...(terminal && options.durationMs !== undefined
        ? { [TIMING_META_KEY]: { durationMs: options.durationMs } }
        : {}),
    },
  };
}

export interface OpenStage {
  toolCallId: string;
  adwId: string;
  phaseId: string;
  name: string;
  /** How long it ran before it was cut off, when the log says (epoch-ms stamps) */
  durationMs?: number;
}

/** When the session log recorded an update (session-log.ts stamps every one). */
function recordedAt(update: SessionUpdate): number | undefined {
  const timing = (update as { _meta?: Record<string, unknown> })._meta?.[TIMING_META_KEY] as
    | { at?: unknown }
    | undefined;
  return typeof timing?.at === "number" ? timing.at : undefined;
}

interface StageMeta {
  adwId?: string;
  phaseId?: string;
  memberName?: string;
}

const isTerminal = (status: unknown) => status === "completed" || status === "failed";

/**
 * The stages a log opened and never closed: what a run that died mid-stage leaves behind, and
 * what a reloaded session would replay as "working" forever.
 */
export function openStages(updates: SessionUpdate[], liveAdwId?: string): OpenStage[] {
  const open = new Map<string, OpenStage & { openedAt?: number }>();
  // The last moment the log heard from anyone: as close as it gets to when the run died
  let lastAt: number | undefined;
  for (const update of updates) {
    lastAt = recordedAt(update) ?? lastAt;
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update")
      continue;
    const meta = (update as { _meta?: Record<string, unknown> })._meta;
    const factory = meta?.[FACTORY_META_KEY] as StageMeta | undefined;
    if (!factory?.adwId || !factory.phaseId) continue;
    if (update.sessionUpdate === "tool_call" && !isTerminal(update.status)) {
      const teammate = meta?.[TEAMMATE_META_KEY] as StageMeta | undefined;
      open.set(update.toolCallId, {
        toolCallId: update.toolCallId,
        adwId: factory.adwId,
        phaseId: factory.phaseId,
        name: teammate?.memberName ?? update.title ?? factory.phaseId,
        openedAt: recordedAt(update),
      });
    } else if (isTerminal(update.status)) {
      open.delete(update.toolCallId);
    }
  }
  return [...open.values()]
    .filter((stage) => stage.adwId !== liveAdwId)
    .map(({ openedAt, ...stage }) =>
      // Nothing logged after it opened means the run died at an unknown moment: no duration
      openedAt !== undefined && lastAt !== undefined && lastAt > openedAt
        ? { ...stage, durationMs: lastAt - openedAt }
        : stage,
    );
}

/** The update that closes a stage its run never did. */
export function interruptedUpdate(stage: OpenStage, reason = "interrupted"): SessionUpdate {
  return {
    sessionUpdate: "tool_call_update",
    toolCallId: stage.toolCallId,
    status: "failed",
    content: [{ type: "content", content: { type: "text", text: reason } }],
    _meta: {
      [TEAMMATE_META_KEY]: {
        memberId: stage.phaseId,
        memberName: stage.name,
        outcome: "cancelled",
      },
      [FACTORY_META_KEY]: { adwId: stage.adwId, phaseId: stage.phaseId, passed: false },
      // An unknown run time is said so explicitly, so the card shows none rather than the
      // few milliseconds between replayed updates
      [TIMING_META_KEY]:
        stage.durationMs !== undefined ? { durationMs: stage.durationMs } : { unknown: true },
    },
  };
}

export interface ActivityThrottle {
  push(phaseId: string, line: string): void;
  /** Drops a phase's pending line and timer: called when the phase ends, so nothing trails it */
  clear(phaseId: string): void;
  clearAll(): void;
}

/**
 * At most one activity update per phase per `intervalMs`, the latest line winning: a chatty agent
 * making forty tool calls in a second would otherwise write forty updates into the chat and
 * the session log.
 */
export function createActivityThrottle(
  send: (phaseId: string, line: string) => void,
  intervalMs = 750,
): ActivityThrottle {
  const state = new Map<
    string,
    { last: number; pending?: string; timer?: ReturnType<typeof setTimeout> }
  >();
  const fire = (phaseId: string, line: string) => {
    const entry = state.get(phaseId) ?? { last: 0 };
    entry.last = Date.now();
    entry.pending = undefined;
    entry.timer = undefined;
    state.set(phaseId, entry);
    send(phaseId, line);
  };
  return {
    push(phaseId, line) {
      const entry = state.get(phaseId) ?? { last: 0 };
      state.set(phaseId, entry);
      const wait = entry.last + intervalMs - Date.now();
      if (wait <= 0 && !entry.timer) return fire(phaseId, line);
      entry.pending = line;
      if (!entry.timer) {
        entry.timer = setTimeout(
          () => {
            const pending = entry.pending;
            if (pending !== undefined) fire(phaseId, pending);
            else entry.timer = undefined;
          },
          Math.max(wait, 0),
        );
        entry.timer.unref?.();
      }
    },
    clear(phaseId) {
      const entry = state.get(phaseId);
      if (entry?.timer) clearTimeout(entry.timer);
      state.delete(phaseId);
    },
    clearAll() {
      for (const phaseId of [...state.keys()]) this.clear(phaseId);
    },
  };
}

export interface RunLine {
  adw: string;
  adwId: string;
  /** The catalog id, which is also the slash command that runs it again */
  adwKey: string;
  status: "success" | "fail" | "cancelled";
  stages: number;
  durationMs: number;
  tokens: number;
  cost: number;
  /** The stage that failed, if one did */
  failedStage?: string;
  /** A stage failed because the user has to act */
  blocked?: boolean;
  reason?: string | null;
}

const firstLine = (text: string) => text.split("\n")[0]?.trim() ?? "";
const clipLine = (text: string, max = 140) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** The chat's opening line for a run. */
export function startLine(adw: string, adwId: string, configId: string): string {
  return `▶ ${adw} · ${adwId} · config ${configId} · #/factory/${adwId}`;
}

/**
 * The chat's ONE closing line for a run. The plan card and the Teammates panel already list
 * every stage, so this only says how it ended, what it cost, and, when the user has to act, what
 * to do next.
 */
export function summaryLine(run: RunLine): string {
  const head = `${run.adw} · ${run.adwId}`;
  const reason = run.reason ? clipLine(firstLine(run.reason)) : "";
  if (run.status === "success") {
    const spend = [
      run.tokens > 0 ? `${fmtTokens(run.tokens)} tok` : "",
      run.cost > 0 ? fmtCost(run.cost) : "",
    ].filter(Boolean);
    return `✅ ${[head, `${run.stages} stages`, fmtDuration(run.durationMs), ...spend].join(" · ")}`;
  }
  if (run.status === "cancelled") {
    return `⏹ ${head} · cancelled${run.failedStage ? ` at ${run.failedStage}` : ""}`;
  }
  if (run.blocked) {
    // What to run is the point of a block, so a list under its first line stays (one per line)...
    const steps = (run.reason ?? "")
      .split("\n")
      .slice(1)
      .filter((l) => l.trim() !== "");
    // ...and the question or instruction itself is never clipped: the user has to answer it
    const ask = firstLine(run.reason ?? "");
    return [`⚠ ${head} · needs you: ${ask} -- then /${run.adwKey}`, ...steps].join("\n");
  }
  if (run.failedStage) return `❌ ${head} · failed at ${run.failedStage}: ${reason}`;
  return `❌ ${head} · not accepted: ${reason || "acceptance not met"} -- retry with /${run.adwKey}`;
}
