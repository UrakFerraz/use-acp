import type { StopReason } from "@agentclientprotocol/sdk";
import type { TurnTiming } from "./types.js";

/** Kept in step with MAX_TURN_USAGES: one timing per turn, one usage row per turn. */
export const MAX_TURN_TIMINGS = 200;

export type TurnActivity = "chunk" | "tool_call";

export interface TurnOutcome {
  stopReason?: StopReason | null;
  error?: string;
}

/**
 * Timing is measured on the client, from the prompt leaving to the response arriving. It
 * needs nothing from the agent, which is the point: token reporting is optional in ACP and
 * most agents skip it, but every agent takes time and runs tools.
 */

/** The turn still in flight, or -1. Only the most recent turn can be open. */
export function openTurnIndex(timings: TurnTiming[]): number {
  const last = timings.length - 1;
  return last >= 0 && timings[last]?.endedAt === undefined ? last : -1;
}

/**
 * Begin a turn. Any turn still open is closed as interrupted first — a prompt that never
 * returned (a cancel, a dropped socket) would otherwise stay open forever and swallow the
 * next turn's chunks.
 */
export function startTurn(timings: TurnTiming[], id: string, now: number): TurnTiming[] {
  const closed = endTurn(timings, {}, now, true);
  return [...closed, { id, startedAt: now, toolCalls: 0 }].slice(-MAX_TURN_TIMINGS);
}

/** Record the first chunk's latency, or another tool call, against the open turn. */
export function noteActivity(timings: TurnTiming[], kind: TurnActivity, now: number): TurnTiming[] {
  const index = openTurnIndex(timings);
  if (index === -1) return timings;
  const turn = timings[index] as TurnTiming;

  const updated: TurnTiming =
    kind === "tool_call"
      ? { ...turn, toolCalls: turn.toolCalls + 1 }
      : turn.firstChunkMs === undefined
        ? { ...turn, firstChunkMs: Math.max(0, now - turn.startedAt) }
        : turn;

  if (updated === turn) return timings;
  const next = [...timings];
  next[index] = updated;
  return next;
}

/** Close the open turn. A no-op when none is open, so a stray response cannot invent one. */
export function endTurn(
  timings: TurnTiming[],
  outcome: TurnOutcome,
  now: number,
  interrupted = false,
): TurnTiming[] {
  const index = openTurnIndex(timings);
  if (index === -1) return timings;
  const turn = timings[index] as TurnTiming;

  const next = [...timings];
  next[index] = {
    ...turn,
    endedAt: now,
    durationMs: Math.max(0, now - turn.startedAt),
    ...(outcome.stopReason === undefined ? {} : { stopReason: outcome.stopReason }),
    ...(outcome.error === undefined ? {} : { error: outcome.error }),
    ...(interrupted ? { interrupted: true } : {}),
  };
  return next;
}

export interface LatencyStats {
  /** turns that have finished */
  turns: number;
  medianMs: number | null;
  slowestMs: number | null;
  medianFirstChunkMs: number | null;
  toolCalls: number;
  errors: number;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

export function latencyStats(timings: TurnTiming[]): LatencyStats {
  const finished = timings.filter((t) => t.durationMs !== undefined);
  return {
    turns: finished.length,
    medianMs: median(finished.map((t) => t.durationMs as number)),
    slowestMs:
      finished.length > 0 ? Math.max(...finished.map((t) => t.durationMs as number)) : null,
    medianFirstChunkMs: median(
      timings.flatMap((t) => (t.firstChunkMs === undefined ? [] : [t.firstChunkMs])),
    ),
    toolCalls: timings.reduce((sum, t) => sum + t.toolCalls, 0),
    errors: timings.filter((t) => t.error !== undefined).length,
  };
}
