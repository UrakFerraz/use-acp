import { totalmem } from "node:os";
import { parseDuration } from "../args.ts";
import type { GuardedConnection, InterruptResult } from "../hub-core.ts";
import { KILL_GRACE_MS } from "../spawn.ts";
import {
  ageMs,
  autoKillable,
  type CpuSample,
  childrenIndex,
  cpuPercent,
  DEFAULT_SETTINGS,
  descendants,
  type FlagReason,
  flag,
  type GuardianSettings,
  goneKeys,
  isProtected,
  type Observed,
  type Owner,
  orphansOf,
  processKey,
  protectedTokens,
} from "./classify.ts";
import {
  PROC_SUPPORTED,
  type ProcInfo,
  readCmdline,
  readMemoryBytes,
  readSnapshot,
  type Snapshot,
} from "./proc.ts";

/**
 * The process guardian of one hub. Once a minute it walks the process tree under every guarded
 * connection's agent (see hub-core.ts `guarded()`), measures what it finds and flags what looks
 * stuck. It reports; a process is ended only when someone asks (`kill`), or by auto-kill, which is
 * off unless turned on and then ends only idle processes that are stuck or orphaned.
 *
 * It remembers every process it has seen under a guarded agent (adoption), so one left running
 * after its agent went away is still found, as an orphan, on the next scans.
 */

export interface GuardianOptions {
  /** The hub's guarded connections, read at every scan */
  guarded: () => GuardedConnection[];
  /** The command the hub runs, whose own programs are never flagged */
  agentCommand: string[];
  settings?: Partial<GuardianSettings>;
  /** Matched against whole command lines: what else never to flag (GUARDIAN_PROTECT) */
  protect?: RegExp;
  intervalMs?: number;
  log?: (line: string) => void;
  /** Stops a guarded connection's turn (hub-core.ts `interrupt`) */
  interrupt?: (connection: string) => InterruptResult;
  /** Between SIGTERM and SIGKILL, for a process asked to end */
  killGraceMs?: number;
  // Seams for tests
  signal?: (pid: number, signal: NodeJS.Signals) => void;
  supported?: boolean;
  readSnapshot?: () => Snapshot;
  readCmdline?: (pid: number) => string[] | null;
  readMemory?: (pid: number) => number | null;
  totalMemoryBytes?: number;
}

/** One watched process as the report shows it */
export interface ProcessView {
  key: string;
  pid: number;
  ppid: number;
  startTicks: number;
  comm: string;
  /** The command line, cut to a length a list can show */
  command: string;
  owner: Owner;
  ageMs: number;
  cpuPercent: number | null;
  memoryBytes: number | null;
  orphan: boolean;
  reasons: FlagReason[];
  /** Asked to end, and not yet past its grace period */
  ending: boolean;
}

export type GuardianEventKind = "flagged" | "killed" | "auto-killed" | "interrupted";

export interface GuardianEvent {
  at: number;
  kind: GuardianEventKind;
  owner: Owner;
  /** The process, or for an interrupt the connection's agent */
  pid: number | null;
  /** The process's key and command; null for an interrupt */
  key: string | null;
  command: string | null;
  reasons: FlagReason[];
}

export type KillResult =
  | { ok: true; pids: number[] }
  | { ok: false; reason: "not-watched" | "gone" };

export interface GuardianReport {
  /** False off Linux: nothing is watched */
  supported: boolean;
  settings: GuardianSettings;
  /** When the last scan ran, or null before the first */
  scannedAt: number | null;
  /** How long it took */
  scanMs: number | null;
  intervalMs: number;
  guarded: GuardedConnection[];
  processes: ProcessView[];
  flagged: ProcessView[];
  events: GuardianEvent[];
}

const DEFAULT_INTERVAL_MS = 60_000;
const MAX_EVENTS = 50;
const MAX_COMMAND = 300;

export class ProcessGuardian {
  #options: GuardianOptions;
  #settings: GuardianSettings;
  #tokens: string[];
  #supported: boolean;
  #readSnapshot: () => Snapshot;
  #readCmdline: (pid: number) => string[] | null;
  #readMemory: (pid: number) => number | null;
  #totalMemory: number;
  /** Every process seen under a guarded agent, by pid and start time, with whose it was */
  #adopted = new Map<string, Owner>();
  /** Command lines don't change: read once per process */
  #argv = new Map<string, string[]>();
  #samples = new Map<string, CpuSample>();
  #flaggedKeys = new Set<string>();
  #events: GuardianEvent[] = [];
  /** Processes sent SIGTERM whose SIGKILL is still to come */
  #ending = new Set<string>();
  #last: { at: number; ms: number; processes: ProcessView[] } | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;

  constructor(options: GuardianOptions) {
    this.#options = options;
    this.#settings = { ...DEFAULT_SETTINGS, ...options.settings };
    this.#tokens = protectedTokens(options.agentCommand);
    this.#supported = options.supported ?? PROC_SUPPORTED;
    this.#readSnapshot = options.readSnapshot ?? (() => readSnapshot());
    this.#readCmdline = options.readCmdline ?? ((pid) => readCmdline(pid));
    this.#readMemory = options.readMemory ?? ((pid) => readMemoryBytes(pid));
    this.#totalMemory = options.totalMemoryBytes ?? totalmem();
  }

  get settings(): GuardianSettings {
    return { ...this.#settings };
  }

  get #intervalMs(): number {
    return this.#options.intervalMs ?? DEFAULT_INTERVAL_MS;
  }

  /** Scans on a timer that doesn't keep the process alive. */
  start(): void {
    if (this.#timer || !this.#supported) return;
    this.#timer = setInterval(() => {
      try {
        this.scan();
      } catch (error) {
        this.#log(`scan failed: ${(error as Error).message}`);
      }
    }, this.#intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Changes some settings; the next scan judges by them. Off forgets the last scan. */
  updateSettings(patch: Partial<GuardianSettings>): GuardianSettings {
    this.#settings = { ...this.#settings, ...patch };
    if (!this.#settings.enabled) this.#last = null;
    this.#log(`settings: ${JSON.stringify(this.#settings)}`);
    return this.settings;
  }

  /** The last scan's findings, with the guarded connections as they are now. */
  report(): GuardianReport {
    const processes = (this.#last?.processes ?? []).map((p) => ({
      ...p,
      ending: this.#ending.has(p.key),
    }));
    return {
      supported: this.#supported,
      settings: this.settings,
      scannedAt: this.#last?.at ?? null,
      scanMs: this.#last?.ms ?? null,
      intervalMs: this.#intervalMs,
      guarded: this.#options.guarded(),
      processes,
      flagged: processes.filter((p) => p.reasons.length > 0),
      events: [...this.#events],
    };
  }

  /**
   * Walks the guarded trees once. Skipped while the guardian is off, and while there is neither a
   * guarded connection nor an adopted process left to follow.
   */
  scan(): GuardianReport {
    const connections = this.#options.guarded();
    if (!this.#supported || !this.#settings.enabled) return this.report();
    if (connections.length === 0 && this.#adopted.size === 0) {
      this.#last = null;
      return this.report();
    }

    const started = performance.now();
    const snapshot = this.#readSnapshot();
    const index = childrenIndex(snapshot.processes);

    // Under a guarded agent now: adopt it (again), with whose it is
    const current = new Map<string, Owner>();
    for (const connection of connections) {
      if (connection.pid === null) continue;
      const owner: Owner = {
        origin: connection.origin,
        label: connection.label,
        connection: connection.connection,
      };
      for (const proc of descendants(connection.pid, snapshot.processes, index)) {
        const key = processKey(proc);
        const argv = this.#argvOf(key, proc.pid);
        if (!argv || isProtected(argv, this.#tokens, this.#options.protect)) continue;
        current.set(key, owner);
        this.#adopted.set(key, owner);
      }
    }
    const orphans = orphansOf(this.#adopted, snapshot, new Set(current.keys()));

    for (const key of goneKeys(this.#adopted, snapshot)) {
      this.#adopted.delete(key);
      this.#argv.delete(key);
      this.#samples.delete(key);
      this.#flaggedKeys.delete(key);
    }

    const observed: Observed[] = [];
    const watch = (key: string, owner: Owner, orphan: boolean) => {
      const proc = snapshot.processes.get(Number(key.split(":")[0]));
      if (!proc) return;
      const sample = { cpuTicks: proc.cpuTicks, at: snapshot.at };
      const cpu = cpuOf(this.#samples.get(key), sample);
      this.#samples.set(key, sample);
      const age = ageMs(proc, snapshot);
      observed.push({
        key,
        pid: proc.pid,
        ppid: proc.ppid,
        startTicks: proc.startTicks,
        comm: proc.comm,
        argv: this.#argv.get(key) ?? [proc.comm],
        owner,
        ageMs: age,
        cpuPercent: cpu,
        // Measured only once it's old enough to be judged
        memoryBytes: age >= this.#settings.minAgeMs ? this.#readMemory(proc.pid) : null,
        orphan,
      });
    };
    for (const [key, owner] of current) watch(key, owner, false);
    for (const { proc, owner } of orphans) watch(processKey(proc), owner, true);

    const reasons = new Map(
      flag(observed, this.#settings, this.#totalMemory).map((f) => [f.key, f.reasons]),
    );
    const processes = observed.map((o) => view(o, reasons.get(o.key) ?? []));
    for (const process of processes) {
      if (process.reasons.length === 0) {
        this.#flaggedKeys.delete(process.key);
      } else if (!this.#flaggedKeys.has(process.key)) {
        this.#flaggedKeys.add(process.key);
        this.#record("flagged", process);
        this.#log(
          `flagged pid ${process.pid} (${process.reasons.join(", ")}) of ${process.owner.origin} ${process.owner.label}: ${process.command}`,
        );
      }
    }

    this.#last = { at: snapshot.at, ms: Math.round(performance.now() - started), processes };

    if (this.#settings.autoKill) {
      for (const process of processes) {
        if (!autoKillable(process) || this.#ending.has(process.key)) continue;
        const proc = snapshot.processes.get(process.pid);
        if (proc) this.#end(proc, snapshot, process.owner, "auto-killed");
      }
    }
    return this.report();
  }

  /**
   * Ends a watched process and everything under it: SIGTERM now, deepest first, then SIGKILL to
   * whatever is still there after the grace period. Only a process the guardian adopted, and only
   * while the pid still names that same process (same start time): a pid the kernel has handed to
   * something else since is never signalled. Its tool call fails; the agent goes on.
   */
  kill(pid: number, startTicks: number): KillResult {
    const key = processKey({ pid, startTicks });
    const owner = this.#adopted.get(key);
    if (!owner) return { ok: false, reason: "not-watched" };
    const snapshot = this.#readSnapshot();
    const proc = snapshot.processes.get(pid);
    if (!proc || processKey(proc) !== key) return { ok: false, reason: "gone" };
    return { ok: true, pids: this.#end(proc, snapshot, owner, "killed") };
  }

  /** Stops the turn of a guarded connection's agent; the agent itself keeps running. */
  interrupt(connection: string): InterruptResult {
    const target = this.#options.guarded().find((g) => g.connection === connection);
    if (!target || !this.#options.interrupt) return { ok: false, reason: "unknown-connection" };
    const result = this.#options.interrupt(connection);
    if (result.ok) {
      const owner = { origin: target.origin, label: target.label, connection };
      this.#events.unshift({
        at: Date.now(),
        kind: "interrupted",
        owner,
        pid: target.pid,
        key: null,
        command: null,
        reasons: [],
      });
      this.#trimEvents();
      this.#log(`interrupted ${target.origin} ${target.label} (session ${result.sessionId})`);
    }
    return result;
  }

  #end(proc: ProcInfo, snapshot: Snapshot, owner: Owner, kind: "killed" | "auto-killed"): number[] {
    const key = processKey(proc);
    const tree = [...descendants(proc.pid, snapshot.processes).reverse(), proc];
    for (const member of tree) this.#signal(member.pid, "SIGTERM");
    this.#ending.add(key);

    const last = this.#last?.processes.find((p) => p.key === key);
    const command = last?.command ?? (this.#argv.get(key) ?? [proc.comm]).join(" ");
    this.#events.unshift({
      at: Date.now(),
      kind,
      owner,
      pid: proc.pid,
      key,
      command,
      reasons: last?.reasons ?? [],
    });
    this.#trimEvents();
    const others = tree.length > 1 ? ` and ${tree.length - 1} under it` : "";
    this.#log(`${kind} pid ${proc.pid}${others} of ${owner.origin} ${owner.label}: ${command}`);

    const timer = setTimeout(() => {
      this.#ending.delete(key);
      let later: Snapshot;
      try {
        later = this.#readSnapshot();
      } catch {
        return;
      }
      for (const member of tree) {
        const now = later.processes.get(member.pid);
        if (now && processKey(now) === processKey(member)) this.#signal(member.pid, "SIGKILL");
      }
    }, this.#options.killGraceMs ?? KILL_GRACE_MS);
    timer.unref?.();
    return tree.map((member) => member.pid);
  }

  #signal(pid: number, signal: NodeJS.Signals): void {
    try {
      (this.#options.signal ?? process.kill)(pid, signal);
    } catch (error) {
      // Gone already is fine; anything else (not ours to signal) is worth a line
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
        this.#log(`could not send ${signal} to pid ${pid}: ${(error as Error).message}`);
      }
    }
  }

  #argvOf(key: string, pid: number): string[] | null {
    const known = this.#argv.get(key);
    if (known) return known;
    const argv = this.#readCmdline(pid);
    if (argv) this.#argv.set(key, argv);
    return argv;
  }

  #record(kind: GuardianEventKind, process: ProcessView): void {
    this.#events.unshift({
      at: Date.now(),
      kind,
      owner: process.owner,
      pid: process.pid,
      key: process.key,
      command: process.command,
      reasons: process.reasons,
    });
    this.#trimEvents();
  }

  #trimEvents(): void {
    this.#events.length = Math.min(this.#events.length, MAX_EVENTS);
  }

  #log(line: string): void {
    this.#options.log?.(`[guardian] ${line}`);
  }
}

/** CPU between scans, to one decimal */
function cpuOf(previous: CpuSample | undefined, current: CpuSample): number | null {
  const percent = cpuPercent(previous, current);
  return percent === null ? null : Math.round(percent * 10) / 10;
}

function view(observed: Observed, reasons: FlagReason[]): ProcessView {
  const command = observed.argv.join(" ");
  return {
    key: observed.key,
    pid: observed.pid,
    ppid: observed.ppid,
    startTicks: observed.startTicks,
    comm: observed.comm,
    command: command.length > MAX_COMMAND ? `${command.slice(0, MAX_COMMAND)}…` : command,
    owner: observed.owner,
    ageMs: observed.ageMs,
    cpuPercent: observed.cpuPercent,
    memoryBytes: observed.memoryBytes,
    orphan: observed.orphan,
    reasons,
    ending: false,
  };
}

/**
 * A settings change as sent to `PUT /guardian/settings`: any of the four, each of its own type.
 * Anything else is refused, so a typo is an error instead of a setting that silently didn't change.
 */
export function parseSettingsPatch(body: unknown): Partial<GuardianSettings> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("settings must be a JSON object");
  }
  const patch: Partial<GuardianSettings> = {};
  for (const [name, value] of Object.entries(body)) {
    if (name === "enabled" || name === "autoKill") {
      if (typeof value !== "boolean") throw new Error(`${name} must be true or false`);
      patch[name] = value;
    } else if (name === "memoryLimitBytes" || name === "minAgeMs") {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new Error(`${name} must be a number, 0 or more`);
      }
      patch[name] = value;
    } else {
      throw new Error(`unknown setting "${name}"`);
    }
  }
  return patch;
}

/**
 * The guardian's settings from the hub's environment, until the backend sets them (stage 5):
 * GUARDIAN_ENABLED=0, GUARDIAN_MEMORY_LIMIT_MB, GUARDIAN_MIN_AGE (5m, 90s...),
 * GUARDIAN_INTERVAL (1m), GUARDIAN_PROTECT (a regular expression).
 */
export function guardianEnv(
  env: NodeJS.ProcessEnv,
): Pick<GuardianOptions, "settings" | "protect" | "intervalMs"> {
  const settings: Partial<GuardianSettings> = {};
  if (env.GUARDIAN_ENABLED !== undefined) settings.enabled = env.GUARDIAN_ENABLED !== "0";
  if (env.GUARDIAN_MEMORY_LIMIT_MB !== undefined) {
    const mb = Number(env.GUARDIAN_MEMORY_LIMIT_MB);
    if (!Number.isFinite(mb) || mb < 0) {
      throw new Error(
        `GUARDIAN_MEMORY_LIMIT_MB must be a number of MB, got "${env.GUARDIAN_MEMORY_LIMIT_MB}"`,
      );
    }
    settings.memoryLimitBytes = mb * 1024 * 1024;
  }
  if (env.GUARDIAN_MIN_AGE !== undefined) settings.minAgeMs = parseDuration(env.GUARDIAN_MIN_AGE);
  return {
    settings,
    protect: env.GUARDIAN_PROTECT ? new RegExp(env.GUARDIAN_PROTECT) : undefined,
    intervalMs: env.GUARDIAN_INTERVAL ? parseDuration(env.GUARDIAN_INTERVAL) : undefined,
  };
}
