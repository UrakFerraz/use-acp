import { basename } from "node:path";
import { CLK_TCK, type ProcInfo, type Snapshot } from "./proc.ts";

/**
 * The guardian's rules, as pure functions over snapshots: which processes belong to a guarded
 * agent, how busy and how old each is, which the guardian must never touch, and which it flags.
 * Nothing here reads `/proc` or keeps state; guardian.ts does both.
 */

/** Who a guarded connection comes from. Only these two are watched (chat sessions are not). */
export const GUARD_ORIGINS = ["software-factory", "agents-teams"] as const;
export type GuardOrigin = (typeof GUARD_ORIGINS)[number];

export function isGuardOrigin(value: unknown): value is GuardOrigin {
  return (GUARD_ORIGINS as readonly unknown[]).includes(value);
}

/** The agent connection a process was started under: what the UI names it by. */
export interface Owner {
  origin: GuardOrigin;
  /** The factory role or teams member, as the connection named itself */
  label: string;
  /** The hub's name for the connection */
  connection: string;
}

export interface GuardianSettings {
  /** Off: no scans at all */
  enabled: boolean;
  /** A process holding at least this much, and idle, is stuck; at twice this it is flagged even busy */
  memoryLimitBytes: number;
  /** Younger processes are not measured, so a build or a test run is left to finish */
  minAgeMs: number;
  /** End stuck processes without asking. Off unless turned on */
  autoKill: boolean;
}

export const DEFAULT_SETTINGS: GuardianSettings = {
  enabled: true,
  memoryLimitBytes: 2 * 1024 ** 3,
  minAgeMs: 5 * 60_000,
  autoKill: false,
};

/** Below this CPU use between two scans, a process counts as making no progress */
export const IDLE_CPU_PERCENT = 5;

// ---------------------------------------------------------------------------------------------
// Identity, trees, age and CPU
// ---------------------------------------------------------------------------------------------

/** A pid alone is reused by the kernel; with its start time it names one process for good. */
export function processKey(proc: Pick<ProcInfo, "pid" | "startTicks">): string {
  return `${proc.pid}:${proc.startTicks}`;
}

export function childrenIndex(processes: Map<number, ProcInfo>): Map<number, number[]> {
  const index = new Map<number, number[]>();
  for (const proc of processes.values()) {
    const siblings = index.get(proc.ppid);
    if (siblings) siblings.push(proc.pid);
    else index.set(proc.ppid, [proc.pid]);
  }
  return index;
}

/** Every process under `rootPid`, nearest first; the root itself is not included. */
export function descendants(
  rootPid: number,
  processes: Map<number, ProcInfo>,
  index: Map<number, number[]> = childrenIndex(processes),
): ProcInfo[] {
  const found: ProcInfo[] = [];
  const seen = new Set<number>([rootPid]);
  const queue = [...(index.get(rootPid) ?? [])];
  while (queue.length > 0) {
    const pid = queue.shift() as number;
    if (seen.has(pid)) continue;
    seen.add(pid);
    const proc = processes.get(pid);
    if (!proc) continue;
    found.push(proc);
    queue.push(...(index.get(pid) ?? []));
  }
  return found;
}

export function ageMs(proc: ProcInfo, snapshot: Pick<Snapshot, "uptimeSec">): number {
  return Math.max(0, Math.round((snapshot.uptimeSec - proc.startTicks / CLK_TCK) * 1000));
}

export interface CpuSample {
  cpuTicks: number;
  at: number;
}

/**
 * CPU use between two scans, in percent of one core (a process on four cores reads 400). Not the
 * lifetime average, so a process that worked hard and then stalled reads as stalled. Null on the
 * first sighting, when there is nothing to compare with.
 */
export function cpuPercent(previous: CpuSample | undefined, current: CpuSample): number | null {
  if (!previous) return null;
  const elapsedSec = (current.at - previous.at) / 1000;
  if (elapsedSec <= 0) return null;
  const usedSec = Math.max(0, current.cpuTicks - previous.cpuTicks) / CLK_TCK;
  return (usedSec / elapsedSec) * 100;
}

// ---------------------------------------------------------------------------------------------
// Protected processes
// ---------------------------------------------------------------------------------------------

/** Programs that run something else: what they run is what the process is */
const LAUNCHERS = new Set([
  "node",
  "npx",
  "npm",
  "pnpm",
  "bun",
  "bunx",
  "deno",
  "tsx",
  "python",
  "python3",
  "uv",
  "uvx",
]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);

/**
 * What a command line runs: its program, plus the script or package a launcher runs, plus the
 * first word a shell's `-c` runs. `node /x/claude-agent-acp/dist/index.js` is claude-agent-acp,
 * not node.
 */
export function executables(argv: string[]): string[] {
  const [program, ...args] = argv;
  if (program === undefined) return [];
  const found = [program];
  const name = basename(program);
  if (LAUNCHERS.has(name)) {
    const target = args.find((arg) => !arg.startsWith("-") && arg !== "exec" && arg !== "dlx");
    if (target !== undefined) found.push(target);
  } else if (SHELLS.has(name)) {
    // -c, or -c among other short flags: `bash -lc "rg foo"`
    const dashC = args.findIndex((arg) => /^-[a-z]*c[a-z]*$/.test(arg));
    const script = args.slice(dashC + 1).find((arg) => !arg.startsWith("-"));
    const first = dashC === -1 ? undefined : script?.trim().split(/\s+/)[0];
    if (first) found.push(first);
  }
  return found;
}

/**
 * The names that mark the hub's own agent, from the command the hub runs. Only what the command
 * runs counts, never its arguments: `--workspace /repo` must not protect every process that
 * mentions /repo.
 */
export function protectedTokens(agentCommand: string[]): string[] {
  return executables(agentCommand)
    .filter((exe) => !LAUNCHERS.has(basename(exe)) && !SHELLS.has(basename(exe)))
    .map((exe) => {
      // "@scope/pkg@1.2.3" → "pkg": what shows up in the installed path or the .bin link
      const unversioned = exe.replace(/(.)@[^/@]+$/, "$1");
      return unversioned.startsWith("@") ? (unversioned.split("/").at(-1) ?? "") : unversioned;
    })
    .filter((token) => token.length > 0);
}

/**
 * The agents' own programs and their tool servers, under whatever hub runs them: the Claude
 * Agent SDK's CLI, the codex/opencode/agy binaries, MCP servers.
 */
const BUILTIN_PROTECTED =
  /claude-agent-acp|claude-agent-sdk|claude-code|codex-acp|mcp|modelcontextprotocol|(^|\/)(claude|codex|opencode|agy)$/;

/**
 * True for a process the guardian never flags nor kills: the agent itself, whatever runs it, and
 * its tool servers. The tool calls they start are their children and are still watched.
 * `extra` (GUARDIAN_PROTECT) is matched against the whole command line.
 */
export function isProtected(argv: string[], tokens: string[], extra?: RegExp): boolean {
  if (extra?.test(argv.join(" "))) return true;
  return executables(argv).some(
    (exe) => BUILTIN_PROTECTED.test(exe) || tokens.some((token) => exe.includes(token)),
  );
}

// ---------------------------------------------------------------------------------------------
// Adoption and orphans
// ---------------------------------------------------------------------------------------------

/**
 * Processes the guardian saw under a guarded agent (adopted) that are alive but no longer under
 * any: the agent went away and left them running. Orphans are found this way, by what was seen
 * before, because a dead parent is replaced by init, by systemd's user manager, or by nothing,
 * depending on the system. A pid now held by a different process (another start time) is not
 * an orphan.
 */
export function orphansOf<T>(
  adopted: Map<string, T>,
  snapshot: Pick<Snapshot, "processes">,
  guardedKeys: Set<string>,
): Array<{ proc: ProcInfo; owner: T }> {
  const orphans: Array<{ proc: ProcInfo; owner: T }> = [];
  for (const [key, owner] of adopted) {
    if (guardedKeys.has(key)) continue;
    const pid = Number(key.split(":")[0]);
    const proc = snapshot.processes.get(pid);
    if (proc && processKey(proc) === key) orphans.push({ proc, owner });
  }
  return orphans;
}

/** Adopted entries whose process is gone, or whose pid another process now holds. */
export function goneKeys<T>(
  adopted: Map<string, T>,
  snapshot: Pick<Snapshot, "processes">,
): string[] {
  return [...adopted.keys()].filter((key) => {
    const proc = snapshot.processes.get(Number(key.split(":")[0]));
    return !proc || processKey(proc) !== key;
  });
}

// ---------------------------------------------------------------------------------------------
// Flags
// ---------------------------------------------------------------------------------------------

/**
 * - stuck: old, holding at least the limit, and idle since the last scan
 * - hog: old and holding twice the limit, busy or not
 * - orphan: old, and its agent is gone
 * - group: every guarded process together holds more than half the machine's memory
 */
export type FlagReason = "stuck" | "hog" | "orphan" | "group";

/** One watched, unprotected process, as measured in a scan. */
export interface Observed {
  key: string;
  pid: number;
  ppid: number;
  startTicks: number;
  comm: string;
  argv: string[];
  owner: Owner;
  ageMs: number;
  /** Null on its first scan */
  cpuPercent: number | null;
  /** Null when it was too young to measure, or gone by the time it was read */
  memoryBytes: number | null;
  orphan: boolean;
}

export interface Flagged extends Observed {
  reasons: FlagReason[];
}

/** The reasons that hold for the process on its own (everything but `group`). */
export function reasonsFor(process: Observed, settings: GuardianSettings): FlagReason[] {
  if (process.ageMs < settings.minAgeMs) return [];
  const reasons: FlagReason[] = [];
  const memory = process.memoryBytes;
  if (
    memory !== null &&
    memory >= settings.memoryLimitBytes &&
    process.cpuPercent !== null &&
    process.cpuPercent < IDLE_CPU_PERCENT
  ) {
    reasons.push("stuck");
  }
  if (memory !== null && memory >= 2 * settings.memoryLimitBytes) reasons.push("hog");
  if (process.orphan) reasons.push("orphan");
  return reasons;
}

/** The processes worth reporting, each with why. Empty when the guardian is off. */
export function flag(
  observed: Observed[],
  settings: GuardianSettings,
  totalMemoryBytes: number,
): Flagged[] {
  if (!settings.enabled) return [];
  const total = observed.reduce((sum, p) => sum + (p.memoryBytes ?? 0), 0);
  const overGroup = total > totalMemoryBytes / 2;
  const flagged: Flagged[] = [];
  for (const process of observed) {
    const reasons = reasonsFor(process, settings);
    if (overGroup && process.memoryBytes !== null) reasons.push("group");
    if (reasons.length > 0) flagged.push({ ...process, reasons });
  }
  return flagged;
}

/**
 * What auto-kill may end without asking: a process that is stuck, or an orphan, and idle. Never
 * one still using CPU (it may yet finish), and never one flagged only because the group is large
 * (no single process is to blame).
 */
export function autoKillable(process: Pick<Flagged, "reasons" | "cpuPercent">): boolean {
  const idle = process.cpuPercent !== null && process.cpuPercent < IDLE_CPU_PERCENT;
  return idle && (process.reasons.includes("stuck") || process.reasons.includes("orphan"));
}
