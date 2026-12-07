import { readdirSync, readFileSync } from "node:fs";

/**
 * Keeps a factory run from taking the WSL VM down. A run stacks agents, a browser and the dev
 * servers on top of whatever already runs; when RAM and swap are both gone the kernel doesn't
 * kill anything (overcommit is on), it thrashes until terminals drop and the VM freezes.
 * So the run checks memory before it starts and cancels itself, cleanly, when it runs short.
 */

export interface MemorySnapshot {
  /** MemAvailable + SwapFree, in MB: what can still be handed out before the VM thrashes */
  headroomMb: number;
  /** /proc/pressure/memory `full avg10`: % of the last 10 s every task was stalled on memory */
  stallPercent: number;
}

export interface MemoryReader {
  read(): MemorySnapshot | undefined;
  /** The biggest processes by resident memory, for the message that tells the engineer what to close */
  largest(count: number): Array<{ name: string; mb: number }>;
}

export const DEFAULT_MIN_HEADROOM_MB = 6144;
export const DEFAULT_ABORT_HEADROOM_MB = 1536;
export const DEFAULT_ABORT_STALL_PERCENT = 20;

const kb = (text: string, key: string): number | undefined => {
  const match = new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, "m").exec(text);
  return match ? Number(match[1]) : undefined;
};

/** MemAvailable + SwapFree from /proc/meminfo text, in MB */
export function parseHeadroomMb(meminfo: string): number | undefined {
  const available = kb(meminfo, "MemAvailable");
  if (available === undefined) return undefined;
  return Math.round((available + (kb(meminfo, "SwapFree") ?? 0)) / 1024);
}

/** `full avg10` from /proc/pressure/memory text */
export function parseStallPercent(pressure: string): number | undefined {
  const match = /^full .*?avg10=([\d.]+)/m.exec(pressure);
  return match ? Number(match[1]) : undefined;
}

/** The real reader, on /proc. `read()` is undefined where /proc has no memory info (not Linux). */
export const procMemory: MemoryReader = {
  read() {
    try {
      const headroomMb = parseHeadroomMb(readFileSync("/proc/meminfo", "utf8"));
      if (headroomMb === undefined) return undefined;
      let stallPercent = 0;
      try {
        stallPercent = parseStallPercent(readFileSync("/proc/pressure/memory", "utf8")) ?? 0;
      } catch {
        // no PSI on this kernel: headroom alone decides
      }
      return { headroomMb, stallPercent };
    } catch {
      return undefined;
    }
  },
  largest(count) {
    const sizes = new Map<string, number>();
    try {
      for (const pid of readdirSync("/proc")) {
        if (!/^\d+$/.test(pid)) continue;
        try {
          const status = readFileSync(`/proc/${pid}/status`, "utf8");
          const name = /^Name:\s+(.+)$/m.exec(status)?.[1];
          const rss = kb(status, "VmRSS");
          if (name && rss) sizes.set(name, (sizes.get(name) ?? 0) + rss / 1024);
        } catch {
          // the process ended while we read it
        }
      }
    } catch {
      return [];
    }
    return [...sizes]
      .map(([name, mb]) => ({ name, mb: Math.round(mb) }))
      .sort((a, b) => b.mb - a.mb)
      .slice(0, count);
  },
};

const mbFromEnv = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isFinite(value) ? value : fallback;
};

/** The headroom a run needs to start; FACTORY_MIN_HEADROOM_MB overrides it, 0 turns the check off */
export const minHeadroomMb = (): number =>
  mbFromEnv("FACTORY_MIN_HEADROOM_MB", DEFAULT_MIN_HEADROOM_MB);

/** The message a blocked preflight shows, or undefined when memory is enough to start */
export function lowMemoryMessage(reader: MemoryReader): string | undefined {
  const min = minHeadroomMb();
  const snapshot = min > 0 ? reader.read() : undefined;
  if (!snapshot || snapshot.headroomMb >= min) return undefined;
  const biggest = reader
    .largest(5)
    .map((p) => `${p.name} ${p.mb} MB`)
    .join(", ");
  return `only ${snapshot.headroomMb} MB of memory (RAM + swap) is free and a run needs ${min} MB: close something first (biggest now: ${biggest || "unknown"}), or lower FACTORY_MIN_HEADROOM_MB`;
}

export interface WatchOptions {
  intervalMs?: number;
  abortHeadroomMb?: number;
  abortStallPercent?: number;
}

/**
 * Checks memory every `intervalMs` and calls `onTrip(reason)` once when headroom drops under
 * `abortHeadroomMb` or the stall passes `abortStallPercent`. Returns the function that stops it.
 */
export function watchMemory(
  reader: MemoryReader,
  onTrip: (reason: string) => void,
  options: WatchOptions = {},
): () => void {
  const abortHeadroom =
    options.abortHeadroomMb ?? mbFromEnv("FACTORY_ABORT_HEADROOM_MB", DEFAULT_ABORT_HEADROOM_MB);
  const abortStall = options.abortStallPercent ?? DEFAULT_ABORT_STALL_PERCENT;
  if (abortHeadroom <= 0) return () => {};
  const timer = setInterval(() => {
    const snapshot = reader.read();
    if (!snapshot) return;
    let reason: string | undefined;
    if (snapshot.headroomMb < abortHeadroom) {
      reason = `memory ran out: ${snapshot.headroomMb} MB (RAM + swap) free, under ${abortHeadroom} MB`;
    } else if (snapshot.stallPercent > abortStall) {
      reason = `memory pressure: every task stalled ${snapshot.stallPercent}% of the last 10 s, over ${abortStall}%`;
    }
    if (reason) {
      clearInterval(timer);
      onTrip(reason);
    }
  }, options.intervalMs ?? 15_000);
  timer.unref();
  return () => clearInterval(timer);
}
