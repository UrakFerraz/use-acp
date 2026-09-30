import type {
  FactoryPhase,
  FactoryPhaseKind,
  FactoryRunStatus,
} from "../../backend/src/contract.ts";
import type { PlannedPhase } from "../software-factory-acp/adw-catalog.ts";
import { axisTicks, ts } from "./factory-format.js";

/**
 * The Software Factory's waterfall: one row per phase, in the order the run took them, each a
 * bar on a shared time axis that runs left to right. Phases are sequential by doctrine, so the
 * bars cascade down and to the right; the layout keeps that readable at any run length, within
 * 100% of the track (no horizontal scroll):
 *
 *  - a fixed zone on the left for the engineer's request (its duration is the human's, and would
 *    otherwise dwarf or vanish next to the agents');
 *  - upstream's sequential cascade: a bar never starts before the previous one ended, and a short
 *    phase (a commit) gets a readable minimum width, the widening pushing later bars right;
 *  - one rescale back into the track, then axis ticks placed through the same piecewise mapping,
 *    so a tick still says the truth about time after the padding;
 *  - while running: the running bar grows with `now`, a "now" line marks the present, and the
 *    phases still to come (the catalog's) are queued ghost rows at the right edge.
 *
 * Pure and deterministic -- no DOM, no clock of its own -- so it is unit tested directly.
 */

export const ZONE_PCT = 12;
export const MIN_BAR_PCT = 3.5;
export const RIGHT_PAD_PCT = 0.4;
export const GHOST_PCT = 4;
export const GHOST_MAX_PCT = 24;
const MIN_SPAN_MS = 1000;

export type WaterfallStatus = "queued" | "running" | "success" | "fail";

export interface WaterfallRow {
  /** A phase's id, or `planned:<name>` for a queued ghost row */
  key: string;
  phaseId: string | null;
  seq: number | null;
  name: string;
  kind: FactoryPhaseKind;
  owner: string | null;
  status: WaterfallStatus;
  ghost: boolean;
  /** Bar geometry, as percentages of the track */
  leftPct: number;
  widthPct: number;
  startedAt: number | null;
  /** ms, or null for a ghost; a running bar's grows with `now` */
  durationMs: number | null;
  /** Tool calls, positioned within the bar (0-100 of its width) */
  ticks: Array<{ xPct: number; ok: boolean }>;
  attempt: number;
  retries: number;
}

export interface WaterfallLayout {
  rows: WaterfallRow[];
  /** Axis ticks as positions on the track */
  axis: Array<{ pct: number; label: string }>;
  /** The present, while the run is running */
  nowPct: number | null;
  /** Width of the request zone (0 when the run has no engineer phase) */
  zonePct: number;
  /** Where the queued ghost rows start */
  ghostStartPct: number | null;
}

export interface WaterfallToolCall {
  phaseId: string | null;
  /** epoch ms: the call's start (its span's midpoint would hide very short phases' calls) */
  t: number;
  ok: boolean;
}

export interface WaterfallInput {
  run: { status: FactoryRunStatus; startedAt: string; endedAt: string | null };
  phases: FactoryPhase[];
  /** The ADW's planned phases, for the ghost rows; empty when the ADW is unknown */
  planned: PlannedPhase[];
  /** Which planned phases are still to come (adw-catalog.ts's remainingPlanned) */
  remaining: (planned: PlannedPhase[], ran: string[]) => PlannedPhase[];
  toolCalls: WaterfallToolCall[];
  nowMs: number;
}

interface Anchor {
  t: number;
  pct: number;
}

/** A piecewise-linear time -> track mapping through monotone anchors, extrapolating past the ends. */
function makeTimeToPct(anchors: Anchor[], fallbackSpan: number, fallbackAvail: number) {
  const points = anchors
    .filter((a) => Number.isFinite(a.t) && Number.isFinite(a.pct))
    .sort((a, b) => a.t - b.t || a.pct - b.pct);
  // Collapse equal times (keep the right-most position, so a tick at a padded instant lands after it)
  const merged: Anchor[] = [];
  for (const point of points) {
    const last = merged[merged.length - 1];
    if (last && last.t === point.t) last.pct = Math.max(last.pct, point.pct);
    else merged.push({ ...point });
  }
  const first = merged[0];
  if (!first) return () => 0;
  return (t: number): number => {
    if (merged.length === 1 || t <= first.t) {
      return first.pct + ((t - first.t) / fallbackSpan) * fallbackAvail;
    }
    for (let i = 1; i < merged.length; i++) {
      const a = merged[i - 1] as Anchor;
      const b = merged[i] as Anchor;
      if (t <= b.t) return a.pct + ((t - a.t) / (b.t - a.t)) * (b.pct - a.pct);
    }
    const last = merged[merged.length - 1] as Anchor;
    return last.pct + ((t - last.t) / fallbackSpan) * fallbackAvail;
  };
}

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));

export function layoutWaterfall(input: WaterfallInput): WaterfallLayout {
  const { run, nowMs } = input;
  const running = run.status === "running";
  const phases = [...input.phases].sort((a, b) => a.seq - b.seq);

  // 1. The time range. A finished run's span never grows with the clock.
  let t0 = ts(run.startedAt);
  let t1 = ts(run.endedAt);
  for (const phase of phases) {
    const start = ts(phase.startedAt);
    const end = ts(phase.endedAt);
    if (Number.isFinite(start)) {
      t0 = Number.isFinite(t0) ? Math.min(t0, start) : start;
      t1 = Number.isFinite(t1) ? Math.max(t1, start) : start;
    }
    if (Number.isFinite(end)) t1 = Number.isFinite(t1) ? Math.max(t1, end) : end;
  }
  if (running) t1 = Number.isFinite(t1) ? Math.max(t1, nowMs) : nowMs;
  if (!Number.isFinite(t0)) t0 = nowMs;
  if (!Number.isFinite(t1) || t1 - t0 < MIN_SPAN_MS) t1 = t0 + MIN_SPAN_MS;

  // 2. The request zone: the first engineer phase that started.
  const request = phases.find((p) => p.kind === "engineer" && Number.isFinite(ts(p.startedAt)));
  const zonePct = request ? ZONE_PCT : 0;

  // 3. The origin: the first non-engineer start, else the request's end.
  const others = phases.filter((p) => p !== request && Number.isFinite(ts(p.startedAt)));
  const firstOther = others.reduce(
    (min, p) => Math.min(min, ts(p.startedAt)),
    Number.POSITIVE_INFINITY,
  );
  let origin = Number.isFinite(firstOther) ? firstOther : ts(request?.endedAt) || t0;
  if (!Number.isFinite(origin)) origin = t0;
  origin = Math.max(origin, t0);
  const postSpan = Math.max(t1 - origin, MIN_SPAN_MS);

  // 4. Room for the phases still to come, while the run is live.
  const ghosts = running
    ? input.remaining(
        input.planned,
        phases.map((p) => p.name),
      )
    : [];
  const ghostZone = Math.min(ghosts.length * GHOST_PCT, GHOST_MAX_PCT);
  const avail = 100 - zonePct - RIGHT_PAD_PCT - ghostZone;

  // 5. Raw bar positions on the post-request span.
  const endOf = (p: FactoryPhase) => {
    const start = ts(p.startedAt);
    const end = ts(p.endedAt);
    if (Number.isFinite(end)) return Math.max(end, start);
    return p.status === "running" && running ? Math.max(nowMs, start) : start;
  };
  const raw = others
    .map((p) => {
      const start = ts(p.startedAt);
      const end = endOf(p);
      return {
        phase: p,
        start,
        end,
        left: ((start - origin) / postSpan) * avail,
        width: ((end - start) / postSpan) * avail,
      };
    })
    .sort((a, b) => a.start - b.start || a.phase.seq - b.phase.seq);

  // 6. Upstream's cascade: never overlap, a readable floor, then one rescale into the track.
  let shift = 0;
  let edge = 0;
  const placed = raw.map((bar) => {
    let left = bar.left + shift;
    if (left < edge) {
      shift += edge - left;
      left = edge;
    }
    const width = Math.max(bar.width, MIN_BAR_PCT);
    shift += width - bar.width;
    edge = left + width;
    return { ...bar, left, width };
  });
  const scale = avail / Math.max(edge, avail);
  const geometry = new Map(
    placed.map((bar) => [
      bar.phase.phaseId,
      { ...bar, left: zonePct + bar.left * scale, width: bar.width * scale },
    ]),
  );

  // 7. Time -> track, through the placed bars, for ticks and the now line.
  const anchors: Anchor[] = [{ t: origin, pct: zonePct }];
  for (const bar of geometry.values()) {
    anchors.push({ t: bar.start, pct: bar.left }, { t: bar.end, pct: bar.left + bar.width });
  }
  const timeToPct = makeTimeToPct(anchors, postSpan, avail);
  const trackEnd = 100 - RIGHT_PAD_PCT - ghostZone;
  const axis = axisTicks(postSpan, 6)
    .map((tick) => ({ pct: timeToPct(origin + tick.offsetMs), label: tick.label }))
    .filter((tick) => tick.pct >= zonePct - 0.01 && tick.pct <= trackEnd + 0.01)
    .filter((tick, i, all) => i === 0 || tick.pct - (all[i - 1]?.pct ?? 0) >= 4);
  const nowPct = running ? clamp(timeToPct(nowMs), zonePct, trackEnd) : null;

  // 8. Tool calls, grouped per phase.
  const callsByPhase = new Map<string, WaterfallToolCall[]>();
  for (const call of input.toolCalls) {
    if (!call.phaseId) continue;
    const list = callsByPhase.get(call.phaseId) ?? [];
    list.push(call);
    callsByPhase.set(call.phaseId, list);
  }

  const rows: WaterfallRow[] = phases.map((phase) => {
    const start = ts(phase.startedAt);
    const started = Number.isFinite(start);
    const end = started ? endOf(phase) : Number.NaN;
    const bar = geometry.get(phase.phaseId);
    const isRequest = phase === request;
    const leftPct = isRequest ? RIGHT_PAD_PCT : (bar?.left ?? trackEnd);
    const widthPct = isRequest ? Math.max(zonePct - 2 * RIGHT_PAD_PCT, 0) : (bar?.width ?? 0);
    const span = Math.max(end - start, 1);
    return {
      key: phase.phaseId,
      phaseId: phase.phaseId,
      seq: phase.seq,
      name: phase.name,
      kind: phase.kind,
      owner: phase.owner,
      status: phase.status,
      ghost: false,
      leftPct,
      widthPct,
      startedAt: started ? start : null,
      durationMs: started ? end - start : null,
      ticks: (callsByPhase.get(phase.phaseId) ?? []).map((call) => ({
        xPct: clamp(((call.t - start) / span) * 100, 1, 99),
        ok: call.ok,
      })),
      attempt: phase.attempt,
      retries: phase.retries,
    };
  });

  // 9. The queued ghosts, side by side after the track.
  const ghostWidth = ghosts.length ? ghostZone / ghosts.length : 0;
  ghosts.forEach((planned, i) => {
    rows.push({
      key: `planned:${planned.name}`,
      phaseId: null,
      seq: null,
      name: planned.name,
      kind: planned.kind,
      owner: planned.owner,
      status: "queued",
      ghost: true,
      leftPct: trackEnd + i * ghostWidth,
      widthPct: Math.max(ghostWidth - 0.4, 0.5),
      startedAt: null,
      durationMs: null,
      ticks: [],
      attempt: 0,
      retries: 0,
    });
  });

  return {
    rows,
    axis,
    nowPct,
    zonePct,
    ghostStartPct: ghosts.length ? trackEnd : null,
  };
}
