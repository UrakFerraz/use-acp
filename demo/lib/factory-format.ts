/**
 * Formatting for the Software Factory view (upstream visualizer's lib/format.ts): durations,
 * clock times, token counts, dollars, and the waterfall's time-axis ticks.
 */

/** An ISO timestamp as epoch ms, or NaN when there is none. */
export function ts(iso: string | null | undefined): number {
  return iso ? Date.parse(iso) : Number.NaN;
}

/** 0.42s, 12.3s, 2m 05s, 1h 03m */
export function fmtDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${(ms / 1000).toFixed(2)}s`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const total = Math.floor(s);
  if (total < 3600) {
    return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
  }
  return `${Math.floor(total / 3600)}h ${String(Math.floor((total % 3600) / 60)).padStart(2, "0")}m`;
}

/** An axis tick's offset from the run's origin: 0s, 30s, 1m, 1m30s, 1h05m */
export function fmtOffset(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const rest = s % 60;
    return rest ? `${m}m${String(rest).padStart(2, "0")}s` : `${m}m`;
  }
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return m ? `${h}h${String(m).padStart(2, "0")}m` : `${h}h`;
}

/** 24-hour wall-clock time, with seconds */
export function fmtClock(iso: string | null | undefined): string {
  const t = ts(iso);
  if (!Number.isFinite(t)) return "—";
  return new Date(t).toLocaleTimeString(undefined, {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** Sep 29 14:03:11 */
export function fmtDate(iso: string | null | undefined): string {
  const t = ts(iso);
  if (!Number.isFinite(t)) return "—";
  const date = new Date(t);
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${fmtClock(iso)}`;
}

/** 950, 12.3k, 1.23M */
export function fmtTokens(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

/** $1.23 at a dollar or more, else four decimals ($0.0042); "—" when nothing was reported */
export function fmtCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd) || usd <= 0) return "—";
  return usd >= 1 ? `$${usd.toFixed(2)}` : `$${usd.toFixed(4)}`;
}

/** Clean steps for a time axis, in seconds: the first one that yields at most `maxTicks`. */
const TICK_STEPS_S = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200];

export interface AxisTick {
  /** ms from the origin */
  offsetMs: number;
  label: string;
}

/** Ticks at clean intervals from 0 up to `spanMs`. */
export function axisTicks(spanMs: number, maxTicks = 6): AxisTick[] {
  if (!Number.isFinite(spanMs) || spanMs <= 0) return [{ offsetMs: 0, label: "0s" }];
  const stepS =
    TICK_STEPS_S.find((step) => spanMs / (step * 1000) <= maxTicks) ??
    Math.ceil(spanMs / 1000 / maxTicks / 3600) * 3600;
  const ticks: AxisTick[] = [];
  for (let t = 0; t <= spanMs + 1; t += stepS * 1000) {
    ticks.push({ offsetMs: t, label: fmtOffset(t) });
  }
  return ticks;
}
