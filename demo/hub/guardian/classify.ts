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

/** A word as a shell reads it: `"rea"` is rea */
const unquote = (word: string) => word.replace(/^(["'])(.*)\1$/, "$2");

/**
 * A command line as words. A process that rewrote its title (npm does) shows it as one string:
 * `npm exec pkg@1.0.0 mcp` is four words, not one.
 */
function words(argv: string[]): string[] {
  const [only] = argv;
  return argv.length === 1 && only !== undefined && /\s/.test(only.trim())
    ? only.trim().split(/\s+/)
    : argv;
}

/** Where a shell's `-c` script is, also among other short flags: `bash -lc "rg foo"` */
function shellScript(args: string[]): string | undefined {
  const dashC = args.findIndex((arg) => /^-[a-z]*c[a-z]*$/.test(arg));
  if (dashC === -1) return undefined;
  return args.slice(dashC + 1).find((arg) => !arg.startsWith("-"));
}

/**
 * What a command line runs: its program, plus the script or package a launcher runs, plus the
 * first word a shell's `-c` runs. `node /x/claude-agent-acp/dist/index.js` is claude-agent-acp,
 * not node.
 */
export function executables(argv: string[]): string[] {
  const [program, ...args] = words(argv);
  if (program === undefined) return [];
  const found = [program];
  const name = basename(program);
  if (LAUNCHERS.has(name)) {
    const target = args.find((arg) => !arg.startsWith("-") && arg !== "exec" && arg !== "dlx");
    if (target !== undefined) found.push(target);
  } else if (SHELLS.has(name)) {
    const first = shellScript(args)?.trim().split(/\s+/)[0];
    if (first) found.push(unquote(first));
  }
  return found;
}

/**
 * The names a program goes by: a package spec without its version (`@scope/pkg@1.2.3` is
 * `@scope/pkg`), or a path's file name plus the packages it lies in
 * (`/n/node_modules/@scope/pkg/dist/cli.js` is `cli.js` and `@scope/pkg`). Never the folders
 * around it: a script under `/tmp/claude-1000/` is not named claude.
 */
export function programNames(exe: string): string[] {
  if (/^(@[^/@\s]+\/)?[^/@\s]+(@[^/\s]*)?$/.test(exe)) return [exe.replace(/(.)@[^/@]*$/, "$1")];
  const segments = exe.split("/").filter(Boolean);
  const names = [segments.at(-1) ?? exe];
  segments.slice(0, -1).forEach((segment, i) => {
    const next = segments[i + 1];
    if (segment.startsWith("@") && next !== undefined && i + 1 < segments.length - 1) {
      names.push(`${segment}/${next}`);
    } else if (
      segments[i - 1] === "node_modules" &&
      !segment.startsWith("@") &&
      segment !== ".bin"
    ) {
      names.push(segment);
    }
  });
  return names;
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

/** A program the hub's agent token names: by name (`opencode`), or by path (`demo/x/index.ts`) */
function runsToken(exe: string, token: string): boolean {
  if (token.includes("/") && !token.startsWith("@")) {
    return exe === token || exe.endsWith(`/${token.replace(/^\.\//, "")}`);
  }
  return programNames(exe).some((name) => name === token || name.endsWith(`/${token}`));
}

/** The agents' own programs, by name: the CLIs, the ACP adapters, the Claude Agent SDK */
const AGENT_PROGRAMS =
  /^(claude|codex|opencode|agy|claude-agent-acp|codex-acp|@anthropic-ai\/claude-(agent-sdk|code).*|@modelcontextprotocol\/.+)$/;
/**
 * A program named for MCP: `mcp-server-linux-x64`, `mcp-server.ts`, `@playwright/mcp`. Not its
 * tests: `node --test mcp-server.test.ts` is a tool call.
 */
const MCP_PROGRAM = /(^|[^a-z0-9])mcp([^a-z0-9]|$)/i;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
/**
 * An argument that starts an MCP server: `rea mcp`, `serena start-mcp-server`, `--mcp`. A path or
 * a file name (`src/mcp/x.ts`, `mcp-server.test.ts`) doesn't count.
 */
const MCP_ARGUMENT = /^-{0,2}([a-z0-9]+-)*mcp(-[a-z0-9]+)*$/i;

/**
 * True for a process the guardian never flags nor kills: the agent itself, whatever runs it, and
 * its tool servers. The tool calls they start are their children and are still watched.
 * Programs are matched by name, never by the folders they sit in. `extra` (GUARDIAN_PROTECT) is
 * matched against the whole command line.
 */
export function isProtected(argv: string[], tokens: string[], extra?: RegExp): boolean {
  if (extra?.test(argv.join(" "))) return true;
  const all = words(argv);
  const [program, ...args] = all;
  if (program === undefined) return false;
  const script = SHELLS.has(basename(program)) ? shellScript(args) : undefined;
  const argumentWords = [...args, ...(script?.trim().split(/\s+/) ?? [])].map(unquote);
  if (argumentWords.some((word) => MCP_ARGUMENT.test(word))) return true;
  return executables(all).some(
    (exe) =>
      programNames(exe).some(
        (name) => AGENT_PROGRAMS.test(name) || (MCP_PROGRAM.test(name) && !TEST_FILE.test(name)),
      ) || tokens.some((token) => runsToken(exe, token)),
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
