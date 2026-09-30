/**
 * Timing carried on an ACP update, and how to print it.
 *
 * This is deliberately separate from `demo/lib/usage.ts`: the agy and teams bridges run under
 * Node's type stripping, which resolves imports on disk, so a module they share must not
 * import anything from `src/` at runtime. `usage.ts` does (it needs `latencyStats`), and a
 * bridge importing it dies at startup with ERR_MODULE_NOT_FOUND.
 */

/**
 * The `_meta` key a bridge uses to report how long a piece of work took, and when an update
 * was recorded. ACP has no duration field on a tool call, and the client's zod schema strips
 * unknown top-level keys from a session update, so `_meta` is the only channel that survives.
 */
export const TIMING_META_KEY = "use-acp/timing";

export interface TimingMeta {
  durationMs?: number;
  /** The work's duration can't be known (a stage cut off by a crash): show none */
  unknown?: boolean;
  /** Wall-clock time the update was recorded, epoch ms */
  at?: number;
}

/** The duration an update carries, if it carries one. */
export function timingMeta(update: { _meta?: Record<string, unknown> | null }): number | null {
  const meta = update._meta?.[TIMING_META_KEY];
  if (!meta || typeof meta !== "object") return null;
  const { durationMs } = meta as Partial<TimingMeta>;
  return typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
    ? durationMs
    : null;
}

/** Whether an update says its duration can't be known. */
export function timingUnknown(update: { _meta?: Record<string, unknown> | null }): boolean {
  const meta = update._meta?.[TIMING_META_KEY];
  return !!meta && typeof meta === "object" && (meta as Partial<TimingMeta>).unknown === true;
}

/** A duration a person can read at a glance: `840ms`, `4.2s`, `3m 07s`. */
export function formatDuration(ms: number | null | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}
