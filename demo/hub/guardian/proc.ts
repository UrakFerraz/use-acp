import { readdirSync, readFileSync } from "node:fs";

/**
 * The guardian's view of the machine's processes, read from Linux's `/proc`. One snapshot is a
 * single pass over `/proc/<pid>/stat`, which is cheap; the more expensive reads (command line,
 * memory) are separate so the guardian can make them only for the processes it watches.
 *
 * Linux only, WSL2 included. Elsewhere `PROC_SUPPORTED` is false and the guardian reports that it
 * can't watch, instead of guessing.
 */

export const PROC_SUPPORTED = process.platform === "linux";

/** Clock ticks per second, the unit of `stat`'s times. Linux has used 100 everywhere for decades. */
export const CLK_TCK = 100;

export interface ProcInfo {
  pid: number;
  ppid: number;
  /** The executable's name, as the kernel keeps it (at most 15 characters) */
  comm: string;
  /** When the process started, in ticks since boot: with the pid, what tells a reused pid apart */
  startTicks: number;
  /** CPU time used so far, user plus system, in ticks */
  cpuTicks: number;
}

export interface Snapshot {
  /** Wall-clock time of the read, in ms */
  at: number;
  /** Seconds since boot at the read, to turn `startTicks` into an age */
  uptimeSec: number;
  processes: Map<number, ProcInfo>;
}

/**
 * Parses one `/proc/<pid>/stat` line. The name sits in parentheses and may itself hold spaces and
 * parentheses, so the fields are counted from the last `)`.
 */
export function parseStat(text: string): ProcInfo | null {
  const open = text.indexOf("(");
  const close = text.lastIndexOf(")");
  if (open === -1 || close < open) return null;
  const pid = Number(text.slice(0, open).trim());
  const comm = text.slice(open + 1, close);
  // Fields from the 3rd (state) on: state=0, ppid=1, utime=11, stime=12, starttime=19
  const rest = text
    .slice(close + 1)
    .trim()
    .split(/\s+/);
  const ppid = Number(rest[1]);
  const utime = Number(rest[11]);
  const stime = Number(rest[12]);
  const startTicks = Number(rest[19]);
  if (![pid, ppid, utime, stime, startTicks].every(Number.isFinite)) return null;
  return { pid, ppid, comm, startTicks, cpuTicks: utime + stime };
}

/** Reads every process's `stat`. A process that exits mid-read is simply left out. */
export function readSnapshot(procRoot = "/proc"): Snapshot {
  const at = Date.now();
  const uptimeSec = Number(readFileSync(`${procRoot}/uptime`, "utf8").split(" ")[0]);
  const processes = new Map<number, ProcInfo>();
  for (const name of readdirSync(procRoot)) {
    if (!/^\d+$/.test(name)) continue;
    let text: string;
    try {
      text = readFileSync(`${procRoot}/${name}/stat`, "utf8");
    } catch {
      continue;
    }
    const info = parseStat(text);
    if (info) processes.set(info.pid, info);
  }
  return { at, uptimeSec, processes };
}

/** The process's arguments, or null when it is gone or has none (a kernel thread). */
export function readCmdline(pid: number, procRoot = "/proc"): string[] | null {
  try {
    const text = readFileSync(`${procRoot}/${pid}/cmdline`, "utf8");
    const argv = text.split("\0");
    if (argv.at(-1) === "") argv.pop();
    return argv.length > 0 ? argv : null;
  } catch {
    return null;
  }
}

/**
 * What the process really holds: resident memory plus what it has pushed to swap. Resident size
 * alone hides a process that has paged out gigabytes, which is the very case the guardian is for.
 * Null when the process is gone or reports neither (a zombie).
 */
export function parseMemoryBytes(status: string): number | null {
  const kb = (field: string) => {
    const match = new RegExp(`^${field}:\\s+(\\d+)\\s+kB`, "m").exec(status);
    return match ? Number(match[1]) : null;
  };
  const rss = kb("VmRSS");
  const swap = kb("VmSwap");
  if (rss === null && swap === null) return null;
  return ((rss ?? 0) + (swap ?? 0)) * 1024;
}

export function readMemoryBytes(pid: number, procRoot = "/proc"): number | null {
  try {
    return parseMemoryBytes(readFileSync(`${procRoot}/${pid}/status`, "utf8"));
  } catch {
    return null;
  }
}
