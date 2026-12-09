import { join } from "node:path";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { z } from "zod";
import type { FactoryPhaseStatus, FactoryRunStatus } from "../../backend/src/contract.ts";
import type { AdwSpec, AgentName } from "./adw-catalog.ts";
import { type AgentCall, executeAgentCall } from "./agents.ts";
import type { SssfConfig } from "./config.ts";
import { checkPhaseParams, type PhaseParams } from "./data-types.ts";
import { BlockedError, RecoverableError } from "./errors.ts";
import { corruptOne, type FaultPlan } from "./faults.ts";
import { commitPaths, type Git } from "./git.ts";
import { type ToolCallSpan, ToolCallTracker } from "./member-events.ts";
import type { MemberPool } from "./member-pool.ts";
import type { FactoryObservability } from "./observability.ts";
import { matches } from "./permissions.ts";
import type { QualityContext } from "./quality.ts";
import type { FactoryTracer } from "./tracer.ts";

/**
 * The Run object: config + adw_id + members + tracer, bound once (upstream's runner.py).
 *
 * `run.phase(params, fn)` is the ONE phase primitive, for all three kinds (engineer, agent,
 * code). Success must be earned: every phase defaults to fail; only a clean return flips it (agent
 * phases additionally require a parsed envelope and green gates, enforced inside `ph.call`).
 */

export interface Phase {
  phaseId: string;
  adwId: string;
  seq: number;
  params: Required<PhaseParams>;
  /** success must be earned */
  status: FactoryPhaseStatus;
  /** the gate-correction attempt the phase is on (0 until a gate fails) */
  attempt: number;
  error: string | null;
  /**
   * Why a failed phase failed, when it wasn't the work's fault (cancelled, or the user must act),
   * or `recovered`: it failed, and a later round of the same run repaired it
   */
  outcome?: "cancelled" | "blocked" | "recovered";
  /** One line on what the phase produced (an envelope's summary, a verdict, a sha) */
  summary?: string;
  startedAt: string;
  endedAt: string | null;
}

export interface PhaseHandle {
  readonly phase: Phase;
  /** A `log` event against this phase; an engineer phase's `input` becomes the run's request. */
  log(payload: Record<string, unknown>): void;
  /** One agent call, only valid inside an agent phase. */
  call<S extends z.ZodObject>(call: AgentCall<S>): Promise<z.infer<S>>;
}

export interface RunDeps {
  adwId: string;
  adw: AdwSpec;
  cfg: SssfConfig;
  workspace: string;
  git: Git;
  members: MemberPool;
  tracer: FactoryTracer;
  /** Agents' spend, as rows for the demo's observability; left out, nothing is recorded */
  observability?: FactoryObservability;
  /** {data_dir}/sessions/{adw_id}: prompts, envelopes, context_handoff/ */
  sessionDir: string;
  /** Images attached to the request, saved as files: paths relative to the workspace */
  attachments?: string[];
  engineer: string;
  acpSessionId?: string;
  signal?: AbortSignal;
  /** Faults to inject on purpose (`--fault`), for an ADW that accepts them */
  faults?: FaultPlan;
  /** Fired as a phase starts/ends, so index.ts can stream plan/tool_call updates to the chat */
  onPhaseStart?: (phase: Phase) => void;
  onPhaseEnd?: (phase: Phase) => void;
  /** A one-line note on what a phase is doing right now: a tool, a gate retry, a verdict */
  onActivity?: (phase: Phase, line: string) => void;
}

export class CancelledError extends Error {
  constructor(message = "cancelled") {
    super(message);
    this.name = "CancelledError";
  }
}

const REQUEST_CHARS = 500;
const ERROR_CHARS = 1000;
const ACTIVITY_CHARS = 80;

export class Run {
  readonly adwId: string;
  readonly adw: AdwSpec;
  readonly cfg: SssfConfig;
  readonly workspace: string;
  readonly git: Git;
  readonly members: MemberPool;
  readonly tracer: FactoryTracer;
  readonly observability: FactoryObservability | undefined;
  readonly sessionDir: string;
  /** Where agents hand work to each other: plan.md, review.md, changes.diff, quality logs */
  readonly contextHandoffDir: string;
  /** Images attached to the request (attachments.ts), relative to the workspace */
  readonly attachments: readonly string[];
  readonly engineer: string;
  readonly acpSessionId: string | undefined;
  readonly signal: AbortSignal | undefined;
  readonly faults: FaultPlan | undefined;
  readonly startedAt = new Date().toISOString();
  readonly phases: Phase[] = [];
  tokens = 0;
  cost = 0;

  #seq = 0;
  /** >0 while a recover() round runs: a failure there doesn't end the run yet */
  #recovering = 0;
  #finished: FactoryRunStatus | undefined;
  #touched = new Set<string>();
  #sent = new Set<AgentName>();
  #sends = new Map<string, number>();
  #trackers = new Map<AgentName, ToolCallTracker>();
  #activePhase = new Map<AgentName, Phase>();
  #onPhaseStart: RunDeps["onPhaseStart"];
  #onPhaseEnd: RunDeps["onPhaseEnd"];
  #onActivity: RunDeps["onActivity"];

  constructor(deps: RunDeps) {
    this.adwId = deps.adwId;
    this.adw = deps.adw;
    this.cfg = deps.cfg;
    this.workspace = deps.workspace;
    this.git = deps.git;
    this.members = deps.members;
    this.tracer = deps.tracer;
    this.observability = deps.observability;
    this.sessionDir = deps.sessionDir;
    this.contextHandoffDir = join(deps.sessionDir, "context_handoff");
    this.attachments = deps.attachments ?? [];
    this.engineer = deps.engineer;
    this.acpSessionId = deps.acpSessionId;
    this.signal = deps.signal;
    this.faults = deps.faults;
    this.#onPhaseStart = deps.onPhaseStart;
    this.#onPhaseEnd = deps.onPhaseEnd;
    this.#onActivity = deps.onActivity;
  }

  /** Opens the run's trace row. Call once, before the first phase. */
  start(): void {
    this.tracer.run({
      adw_name: this.adw.script,
      engineer: this.engineer,
      config_id: this.cfg.id,
      status: "running",
      acp_session_id: this.acpSessionId ?? null,
      workspace: this.workspace,
      started_at: this.startedAt,
      total_tokens: 0,
      total_cost: 0,
    });
  }

  get finished(): FactoryRunStatus | undefined {
    return this.#finished;
  }

  // ── the phase primitive ──────────────────────────────────────────────────────

  async phase<T>(input: PhaseParams, fn: (ph: PhaseHandle) => Promise<T>): Promise<T> {
    const params = checkPhaseParams(input) as Required<PhaseParams>;
    this.checkCancelled();
    const seq = ++this.#seq;
    const phase: Phase = {
      phaseId: `${this.adwId}_${String(seq).padStart(2, "0")}_${params.name}`,
      adwId: this.adwId,
      seq,
      params,
      status: "running",
      attempt: 0,
      error: null,
      startedAt: new Date().toISOString(),
      endedAt: null,
    };
    this.phases.push(phase);
    this.tracer.phase({
      phase_id: phase.phaseId,
      seq,
      name: params.name,
      kind: params.kind,
      owner: params.owner,
      description: params.description,
      status: "running",
      attempt: 0,
      retries: params.retries,
      started_at: phase.startedAt,
    });
    this.tracer.event({
      type: "phase_start",
      phase_id: phase.phaseId,
      name: params.name,
      payload: { kind: params.kind, owner: params.owner, description: params.description },
    });
    this.#onPhaseStart?.(phase);

    const handle: PhaseHandle = {
      phase,
      log: (payload) => this.#log(phase, payload),
      call: (call) => {
        if (params.kind !== "agent") {
          throw new Error("ph.call() is only valid inside an agent phase");
        }
        return executeAgentCall(this, phase, call);
      },
    };

    try {
      const result = await fn(this.#inject(phase, handle));
      phase.status = "success";
      phase.endedAt = new Date().toISOString();
      this.tracer.event({
        type: "phase_end",
        phase_id: phase.phaseId,
        name: params.name,
        payload: { status: "success" },
      });
      this.updatePhase(phase);
      this.#onPhaseEnd?.(phase);
      return result;
    } catch (error) {
      phase.status = "fail";
      phase.error = (error instanceof Error ? error.message : String(error)).slice(0, ERROR_CHARS);
      if (error instanceof CancelledError || this.signal?.aborted) phase.outcome = "cancelled";
      else if (error instanceof BlockedError) phase.outcome = "blocked";
      phase.endedAt = new Date().toISOString();
      this.tracer.event({
        type: "error",
        phase_id: phase.phaseId,
        name: params.name,
        payload: { error: phase.error },
      });
      this.tracer.event({
        type: "phase_end",
        phase_id: phase.phaseId,
        name: params.name,
        payload: { status: "fail" },
      });
      this.updatePhase(phase);
      // A failed phase ends the run on the spot, as upstream's does: the trace must not read
      // "running" while the ADW unwinds. Inside recover() the run goes on, so it stays running.
      if (this.#recovering === 0) {
        this.tracer.run({
          status: this.signal?.aborted ? "cancelled" : "fail",
          ended_at: phase.endedAt,
          error: phase.error,
        });
      }
      this.#onPhaseEnd?.(phase);
      throw error;
    }
  }

  /** Fires the phase's injected fault, if one is pending for its stage (see faults.ts) */
  #inject(phase: Phase, handle: PhaseHandle): PhaseHandle {
    const fault = this.faults?.take(phase.params.name);
    if (!fault) return handle;
    const flag = `--fault ${fault.stage}:${fault.kind}`;
    const note = (extra: Record<string, unknown> = {}) =>
      this.tracer.event({
        type: "log",
        phase_id: phase.phaseId,
        name: "fault_injected",
        payload: { stage: fault.stage, kind: fault.kind, phase: phase.params.name, ...extra },
      });
    if (fault.kind === "throw") {
      note();
      throw new RecoverableError(
        `injected fault: ${phase.params.name} failed on purpose (${flag})`,
      );
    }
    if (fault.kind === "corrupt") {
      const ours = this.touchedPaths.filter((p) => !p.startsWith(this.cfg.defaults.data_dir));
      note({ file: corruptOne(this.workspace, ours) ?? null });
      return handle;
    }
    note();
    if (fault.kind === "reject") {
      return {
        ...handle,
        call: async (call) => {
          const verdict = await handle.call(call);
          return {
            ...verdict,
            approved: false,
            blocking: [`injected fault (${flag}): revise once before approval`],
          };
        },
      };
    }
    return {
      ...handle,
      call: async (call) => {
        await handle.call(call);
        throw new Error(`${phase.params.owner} reported status="fail": injected fault (${flag})`);
      },
    };
  }

  /** Runs `fn` as one recovery round: a phase failing inside it leaves the run running. */
  async recovering<T>(fn: () => Promise<T>): Promise<T> {
    this.#recovering++;
    try {
      return await fn();
    } finally {
      this.#recovering--;
    }
  }

  /** Marks every failed phase from `fromSeq` on as recovered: a later round repaired it. */
  markRecovered(fromSeq: number): Phase[] {
    const healed = this.phases.filter(
      (p) => p.seq >= fromSeq && p.status === "fail" && p.outcome === undefined,
    );
    for (const phase of healed) {
      phase.outcome = "recovered";
      this.tracer.event({
        type: "log",
        phase_id: phase.phaseId,
        name: phase.params.name,
        payload: { recovered: true },
      });
    }
    return healed;
  }

  /** The seq the next phase gets */
  get nextSeq(): number {
    return this.#seq + 1;
  }

  /** A member whose connection died: start a fresh one, which needs its system prompt again */
  resetMember(agent: AgentName): void {
    this.members.reset(agent);
    this.#sent.delete(agent);
  }

  /** Re-sends a phase's current state (attempt, status, error, end). */
  updatePhase(phase: Phase): void {
    this.tracer.phase({
      phase_id: phase.phaseId,
      status: phase.status,
      attempt: phase.attempt,
      error: phase.error,
      ended_at: phase.endedAt,
    });
  }

  #log(phase: Phase, payload: Record<string, unknown>): void {
    this.tracer.event({ type: "log", phase_id: phase.phaseId, name: phase.params.name, payload });
    if (phase.params.kind === "engineer" && "input" in payload) {
      this.tracer.run({ request: String(payload.input).slice(0, REQUEST_CHARS) });
    }
  }

  /** Reports what a phase is doing, in one short line (never throws into the phase). */
  activity(phase: Phase, line: string): void {
    try {
      this.#onActivity?.(
        phase,
        line.length > ACTIVITY_CHARS ? `${line.slice(0, ACTIVITY_CHARS - 1)}…` : line,
      );
    } catch {
      // progress reporting must never fail the work
    }
  }

  checkCancelled(): void {
    if (this.signal?.aborted) throw new CancelledError();
  }

  // ── usage (run totals, sent as absolute values) ──────────────────────────────

  addUsage(tokens: number, cost: number): void {
    this.tokens += Number.isFinite(tokens) ? tokens : 0;
    this.cost += Number.isFinite(cost) ? cost : 0;
    this.tracer.run({ total_tokens: this.tokens, total_cost: this.cost });
  }

  // ── agent sessions ───────────────────────────────────────────────────────────

  /** Whether this is the agent's first send in the run: it decides the system-prompt wrapping. */
  isFirstSendFor(agent: AgentName): boolean {
    return !this.#sent.has(agent);
  }

  markSent(agent: AgentName): void {
    this.#sent.add(agent);
  }

  /** Numbers an agent's sends within a phase, from 1, so each gets its own observability row. */
  nextSend(phaseId: string, agent: AgentName): number {
    const key = `${phaseId}:${agent}`;
    const n = (this.#sends.get(key) ?? 0) + 1;
    this.#sends.set(key, n);
    return n;
  }

  /** Routes the agent's tool calls to this phase until `deactivate`. */
  activate(agent: AgentName, phase: Phase): void {
    this.#activePhase.set(agent, phase);
  }

  /** Stops routing, closing (as not ok) any tool call the agent left open. */
  deactivate(agent: AgentName): void {
    const phase = this.#activePhase.get(agent);
    const tracker = this.#trackers.get(agent);
    if (phase && tracker) for (const span of tracker.flush()) this.#traceTool(agent, phase, span);
    this.#activePhase.delete(agent);
  }

  /** Every raw update an agent's member sends: a finished tool call is traced as it ends. */
  onMemberUpdate(agent: AgentName, update: SessionUpdate): void {
    let tracker = this.#trackers.get(agent);
    if (!tracker) {
      tracker = new ToolCallTracker();
      this.#trackers.set(agent, tracker);
    }
    const span = tracker.observe(update);
    const phase = this.#activePhase.get(agent);
    if (span && phase) this.#traceTool(agent, phase, span);
  }

  #traceTool(agent: AgentName, phase: Phase, span: ToolCallSpan): void {
    this.activity(phase, span.ok ? span.label : `${span.label} ✗`);
    this.tracer.event({
      type: "tool_call",
      phase_id: phase.phaseId,
      name: span.label,
      started_at: new Date(span.startedAt).toISOString(),
      ended_at: new Date(span.endedAt).toISOString(),
      payload: {
        tool: span.tool,
        tool_call_id: span.toolCallId,
        args: span.args,
        ok: span.ok,
        result_snippet: span.resultSnippet,
        duration_ms: span.endedAt - span.startedAt,
        agent,
      },
    });
  }

  // ── what agents touched, and committing it ───────────────────────────────────

  get touchedPaths(): string[] {
    return [...this.#touched].sort();
  }

  /** Whether `path` is where a tool writes its own output: never an agent's work */
  isToolOutput(path: string): boolean {
    return this.cfg.defaults.tool_output.some((pattern) => matches(path, pattern));
  }

  recordTouched(paths: string[]): void {
    for (const path of paths) if (!this.isToolOutput(path)) this.#touched.add(path);
  }

  /**
   * Commits every path an agent touched (and was permitted to) since the last commit. Upstream
   * runs `git add -A`; in an engineer's own working tree that would sweep up unrelated work, so
   * only the agents' paths are staged. Nothing touched raises, exactly like upstream's
   * "nothing to commit".
   */
  async commit(message: string): Promise<string> {
    const paths = this.touchedPaths.filter((p) => !p.startsWith(this.cfg.defaults.data_dir));
    const sha = await commitPaths(this.git, message, paths);
    this.#touched.clear();
    return sha;
  }

  // ── quality blocks ───────────────────────────────────────────────────────────

  /** What quality.ts needs for a check run inside the current phase. */
  qualityContext(): QualityContext {
    const phase = this.phases[this.phases.length - 1];
    const seq = String(phase?.seq ?? 0).padStart(2, "0");
    return {
      workspace: this.workspace,
      config: this.cfg.quality,
      signal: this.signal,
      logDir: (name) => join(this.contextHandoffDir, "quality", `${seq}_${name}`),
      onCheck: (result, span) => {
        if (!phase) return;
        this.activity(
          phase,
          result.skipped
            ? `quality: ${result.name} skipped`
            : `quality: ${result.name} ${result.passed ? "✓" : `✗ exit ${result.returncode}`}`,
        );
        this.tracer.event({
          type: "tool_call",
          phase_id: phase.phaseId,
          name: `quality:${result.name}`,
          started_at: span.startedAt,
          ended_at: span.endedAt,
          payload: {
            tool: "quality",
            operation: result.name,
            command: result.command,
            returncode: result.returncode,
            ok: result.passed,
            skipped: result.skipped,
            output_artifact: result.output_artifact,
            duration_ms: Math.round(result.duration_seconds * 1000),
          },
        });
      },
    };
  }

  // ── run outcome ──────────────────────────────────────────────────────────────

  /**
   * Finalizes the run: call it once (later calls return the first result). Two criteria, not
   * one: every phase must have passed, AND the ADW's own acceptance test must hold. A test phase
   * that ran the suite did its job even when the suite came back red, so the PHASE succeeds while
   * the RUN must not.
   */
  finish(accepted = true, reason = ""): FactoryRunStatus {
    if (this.#finished) return this.#finished;
    // A phase that failed and was repaired later in the run doesn't count against it
    const phasesOk =
      this.phases.length > 0 &&
      this.phases.every((p) => p.status === "success" || p.outcome === "recovered");
    const ok = phasesOk && accepted;
    if (phasesOk && !accepted) {
      this.tracer.event({
        type: "error",
        phase_id: this.phases[this.phases.length - 1]?.phaseId ?? null,
        name: "not_accepted",
        payload: { reason: reason || "the run's acceptance criterion was not met" },
      });
    }
    const status: FactoryRunStatus = this.signal?.aborted ? "cancelled" : ok ? "success" : "fail";
    this.#finished = status;
    const failed = this.phases.find((p) => p.status === "fail" && p.outcome !== "recovered");
    this.tracer.run({
      status,
      ended_at: new Date().toISOString(),
      error: ok ? null : (failed?.error ?? (reason || null)),
    });
    return status;
  }
}

/** Who is running the factory: ENGINEER_NAME, else git's user.name, else $USER. */
export async function engineerName(git: Git): Promise<string> {
  const fromEnv = process.env.ENGINEER_NAME?.trim();
  if (fromEnv) return fromEnv;
  const result = await git.run(["config", "user.name"]);
  if (result.code === 0 && result.stdout.trim()) return result.stdout.trim();
  return process.env.USER ?? "engineer";
}
