import type { RoleName } from "../adw-catalog.ts";
import type { Run } from "../runner.ts";

export interface AdwResult {
  accepted: boolean;
  /** Why the run wasn't accepted (tests still red, review not approved, etc). Unset on success. */
  reason?: string;
}

/**
 * One ADW's whole logic: given a run (already wired to its git/members/tracer) and the user's
 * request text, drives whatever phases that ADW needs and reports whether the work was accepted.
 * A thrown error (GateFailure, PermissionBreach, a phase description bug, cancellation, ...) is a
 * pipeline malfunction and is left to propagate to index.ts, which maps it to `run.finish(false,
 * message)`. Returning `{accepted: false}` is instead a legitimate business outcome — tests still
 * red, or a reviewer still not satisfied, after every retry budget is spent.
 */
export type AdwFn = (run: Run, prompt: string, opts: { agent?: RoleName }) => Promise<AdwResult>;
