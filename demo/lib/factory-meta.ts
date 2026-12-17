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

/**
 * The `_meta` key on a run's closing chat line that carries its outputs (AdwOutputs in
 * demo/software-factory-acp/adws/types.ts): the branch it pushed, the release it put in
 * production. The Kanban worker reads it to tell the card.
 */
export const FACTORY_OUTPUTS_KEY = "use-acp/factory-outputs";

export interface FactoryOutputs {
  branch?: string;
  released?: { sha: string; from: string; base: string; url: string };
  reverted?: { from: string; to: string };
}

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** The outputs an update carries, if any; malformed fields are dropped */
export function factoryOutputs(update: {
  _meta?: Record<string, unknown> | null;
}): FactoryOutputs | null {
  const raw = update._meta?.[FACTORY_OUTPUTS_KEY];
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const out: FactoryOutputs = {};
  if (str(v.branch)) out.branch = v.branch;
  const r = v.released as Record<string, unknown> | undefined;
  if (r && str(r.sha) && str(r.from) && str(r.base) && str(r.url)) {
    out.released = { sha: r.sha, from: r.from, base: r.base, url: r.url };
  }
  const b = v.reverted as Record<string, unknown> | undefined;
  if (b && str(b.from) && str(b.to)) out.reverted = { from: b.from, to: b.to };
  return out;
}
