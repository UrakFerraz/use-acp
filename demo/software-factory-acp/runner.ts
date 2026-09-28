import type {
  FactoryEventType,
  FactoryPhaseKind,
  FactoryRunStatus,
} from "../../backend/src/contract.ts";
import { TurnUsage } from "../teams-acp/turn-usage.ts";
import type { RoleName } from "./adw-catalog.ts";
import type { AgentCallSpec } from "./execute.ts";
import { executeAgentCall } from "./execute.ts";
import { commitPaths, type Git } from "./git.ts";
import { ToolCallTracker } from "./member-events.ts";
import type { MemberPool } from "./member-pool.ts";
import type { RosterSpec } from "./roster.ts";
import type { FactoryTracer } from "./tracer.ts";

export interface PhaseParams {
  name: string;
  kind: FactoryPhaseKind;
  /** What this phase is for. Must say something beyond just restating the phase's own name. */
  description: string;
  owner?: RoleName;
}

export interface Phase {
  phaseId: string;
  seq: number;
  name: string;
  kind: FactoryPhaseKind;
  description: string;
  owner?: RoleName;
}

export interface PhaseLogPayload {
  message?: string;
  role?: string;
  type?: FactoryEventType;
  attributes?: Record<string, unknown>;
}

export interface PhaseHandle {
  readonly phase: Phase;
  log(payload: PhaseLogPayload): void;
  call<T>(call: AgentCallSpec<T>): Promise<T>;
}

export interface RunDeps {
  adwId: string;
  adw: string;
  rosterId?: string;
  roster: RosterSpec;
  workspace: string;
  git: Git;
  members: MemberPool;
  tracer: FactoryTracer;
  /** `<workspace>/.factory/sessions/<adwId>`, where prompt/envelope audit copies are saved. */
  sessionDir: string;
  acpSessionId?: string;
  signal?: AbortSignal;
  /** Fired right as a phase starts/ends, so a caller (index.ts) can stream `plan`/`tool_call` updates live. */
  onPhaseStart?: (phase: Phase) => void;
  onPhaseEnd?: (phase: Phase, outcome: { status: "success" | "failed"; error?: string }) => void;
}

function normalizeForDescriptionCheck(s: string): string {
  return s
    .toLowerCase()
    .replace(/[_.\-\s]+/g, " ")
    .trim();
}

/**
 * A description that, once case/underscore/period/whitespace differences are ignored, just says
 * the phase's own name back is not a description — SSSF's "agent proposes, code disposes" only
 * works if a human (or a later agent reading the trace) can tell from the description alone what
 * the phase was actually for.
 */
function isJustThePhaseName(name: string, description: string): boolean {
  return normalizeForDescriptionCheck(description) === normalizeForDescriptionCheck(name);
}

/**
 * Runs one ADW: a sequence of phases, each either a deterministic step or an agent call, with a
 * shared tracer, git, member pool and token ledger. `runner.ts` is deliberately dumb about what
 * any given ADW does — `adws/*.ts` decide the phase sequence; this just accounts for it.
 */
export class Run {
  readonly adwId: string;
  readonly adw: string;
  readonly rosterId: string | undefined;
  readonly roster: RosterSpec;
  readonly workspace: string;
  readonly git: Git;
  readonly members: MemberPool;
  readonly tracer: FactoryTracer;
  readonly sessionDir: string;
  readonly acpSessionId: string | undefined;
  readonly signal: AbortSignal | undefined;
  readonly usage = new TurnUsage();
  readonly startedAt = new Date().toISOString();

  #seq = 0;
  #touched = new Set<string>();
  #firstSend = new Set<RoleName>();
  #trackers = new Map<RoleName, ToolCallTracker>();
  #finished: FactoryRunStatus | undefined;
  #onPhaseStart: ((phase: Phase) => void) | undefined;
  #onPhaseEnd:
    | ((phase: Phase, outcome: { status: "success" | "failed"; error?: string }) => void)
    | undefined;

  constructor(deps: RunDeps) {
    this.adwId = deps.adwId;
    this.adw = deps.adw;
    this.rosterId = deps.rosterId;
    this.roster = deps.roster;
    this.workspace = deps.workspace;
    this.git = deps.git;
    this.members = deps.members;
    this.tracer = deps.tracer;
    this.sessionDir = deps.sessionDir;
    this.acpSessionId = deps.acpSessionId;
    this.signal = deps.signal;
    this.#onPhaseStart = deps.onPhaseStart;
    this.#onPhaseEnd = deps.onPhaseEnd;
  }

  /** Every path touched (and permitted) by an agent call so far, in the current commit segment. */
  get touchedPaths(): string[] {
    return [...this.#touched];
  }

  /** Whether this is the role's first send within the whole run — decides firstMessage() wrapping. */
  isFirstSendFor(role: RoleName): boolean {
    return !this.#firstSend.has(role);
  }

  markSent(role: RoleName): void {
    this.#firstSend.add(role);
  }

  recordTouched(paths: string[]): void {
    for (const path of paths) this.#touched.add(path);
  }

  /** The tool-call tracker a role's member updates should be observed into. */
  trackerFor(role: RoleName): ToolCallTracker {
    let tracker = this.#trackers.get(role);
    if (!tracker) {
      tracker = new ToolCallTracker();
      this.#trackers.set(role, tracker);
    }
    return tracker;
  }

  /**
   * Runs one phase. A thrown error inside `fn` marks the phase failed (there is no "cancelled"
   * FactoryPhaseStatus, so a CancelledError is recorded as failed too, with that reason), logs
   * `error` + `phase_end` tracer events, and rethrows — the caller (an ADW function) is expected
   * to let that abort the whole run rather than catch it.
   */
  async phase<T>(params: PhaseParams, fn: (ph: PhaseHandle) => Promise<T>): Promise<T> {
    if (!params.description.trim()) {
      throw new Error(`phase "${params.name}": description must not be blank`);
    }
    if (isJustThePhaseName(params.name, params.description)) {
      throw new Error(
        `phase "${params.name}": description "${params.description}" just restates the phase name`,
      );
    }

    const seq = this.#seq++;
    const phase: Phase = {
      phaseId: `${this.adwId}_${String(seq).padStart(2, "0")}_${params.name}`,
      seq,
      name: params.name,
      kind: params.kind,
      description: params.description,
      owner: params.owner,
    };

    this.tracer.phase({
      id: phase.phaseId,
      seq,
      name: phase.name,
      kind: phase.kind,
      status: "running",
      description: phase.description,
      started_at: new Date().toISOString(),
    });
    this.tracer.event({
      type: "phase_start",
      phase_id: phase.phaseId,
      message: phase.description,
    });
    this.#onPhaseStart?.(phase);

    const handle: PhaseHandle = {
      phase,
      log: (payload) => {
        this.tracer.event({
          type: payload.type ?? "log",
          phase_id: phase.phaseId,
          role: payload.role,
          message: payload.message,
          payload: payload.attributes ?? {},
        });
      },
      call: (call) => executeAgentCall(this, handle, call),
    };

    try {
      const result = await fn(handle);
      this.tracer.phase({
        id: phase.phaseId,
        seq,
        name: phase.name,
        kind: phase.kind,
        status: "success",
        ended_at: new Date().toISOString(),
      });
      this.tracer.event({ type: "phase_end", phase_id: phase.phaseId, message: "success" });
      this.#onPhaseEnd?.(phase, { status: "success" });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.tracer.phase({
        id: phase.phaseId,
        seq,
        name: phase.name,
        kind: phase.kind,
        status: "failed",
        ended_at: new Date().toISOString(),
        reason: message,
      });
      this.tracer.event({ type: "error", phase_id: phase.phaseId, message });
      this.tracer.event({ type: "phase_end", phase_id: phase.phaseId, message: "failed" });
      this.#onPhaseEnd?.(phase, { status: "failed", error: message });
      throw error;
    }
  }

  /**
   * Commits every path touched (and permitted) since the last commit — never `git add -A`. A
   * commit segment with nothing touched is a no-op (returns undefined) rather than an error, so
   * an ADW step that made no changes (e.g. FACTORY_COMMITS=off, or a phase that only read) can
   * always call this unconditionally.
   */
  async commit(ph: PhaseHandle, message: string): Promise<string | undefined> {
    const paths = this.touchedPaths;
    if (paths.length === 0 || process.env.FACTORY_COMMITS === "off") return undefined;
    const sha = await commitPaths(this.git, message, paths);
    this.#touched.clear();
    this.tracer.event({
      type: "commit",
      phase_id: ph.phase.phaseId,
      message: sha,
      payload: { paths, message },
    });
    return sha;
  }

  /** Finalizes the run's tracer row. Idempotent: a second call returns the first result. */
  finish(accepted = true, reason?: string): "success" | "fail" | "cancelled" {
    if (this.#finished) {
      return this.#finished === "success"
        ? "success"
        : this.#finished === "failed"
          ? "fail"
          : "cancelled";
    }
    const status: FactoryRunStatus = this.signal?.aborted
      ? "cancelled"
      : accepted
        ? "success"
        : "failed";
    this.#finished = status;
    this.tracer.run({
      adw: this.adw,
      roster_id: this.rosterId ?? null,
      status,
      acp_session_id: this.acpSessionId ?? null,
      workspace: this.workspace,
      started_at: this.startedAt,
      ended_at: new Date().toISOString(),
      reason: reason ?? null,
    });
    this.tracer.event({ type: "run_end", message: reason ?? status });
    return status === "failed" ? "fail" : status === "cancelled" ? "cancelled" : "success";
  }
}
