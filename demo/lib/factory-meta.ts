/**
 * The `_meta` key the software-factory-acp agent tags a phase's updates with, so the demo can
 * show gate/retry/attempt info for that phase apart from its teammate panel entry (see
 * TEAMMATE_META_KEY in demo/lib/teammates.ts, which this rides alongside).
 *
 * Node-safe on purpose (no `src/` imports): this is imported from demo/software-factory-acp,
 * which runs under Node's type stripping, same constraint as demo/lib/timing-meta.ts.
 */
export const FACTORY_META_KEY = "use-acp/factory";

export interface FactoryMeta {
  adwId: string;
  phaseId: string;
  /** The gate currently running/just ran for this phase, if any */
  gate?: string;
  /** Which attempt (1-based) this update belongs to, for a phase with retries */
  attempt?: number;
  /** Whether the phase's gates (or the phase overall) passed, once known */
  passed?: boolean;
}

/** The factory meta an update carries, if it carries one. */
export function factoryMeta(update: {
  _meta?: Record<string, unknown> | null;
}): FactoryMeta | null {
  const meta = update._meta?.[FACTORY_META_KEY];
  if (!meta || typeof meta !== "object") return null;
  const value = meta as Partial<FactoryMeta>;
  return typeof value.adwId === "string" && typeof value.phaseId === "string"
    ? (value as FactoryMeta)
    : null;
}
