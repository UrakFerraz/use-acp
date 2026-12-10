import { afterEach, describe, expect, it, vi } from "vitest";
import {
  lowMemoryMessage,
  type MemoryReader,
  parseCgroupHeadroomMb,
  parseHeadroomMb,
  parseStallPercent,
  watchMemory,
} from "./memory-guard.ts";

const MEMINFO = `MemTotal:       16325576 kB
MemFree:         3000000 kB
MemAvailable:    7340032 kB
SwapTotal:       4194304 kB
SwapFree:        1048576 kB
`;
const PSI = `some avg10=1.50 avg60=0.00 avg300=5.78 total=1111353069
full avg10=12.25 avg60=0.00 avg300=5.30 total=1064940657
`;

const reader = (headroomMb: number, stallPercent = 0): MemoryReader => ({
  read: () => ({ headroomMb, stallPercent }),
  largest: () => [
    { name: "claude", mb: 410 },
    { name: "next-server", mb: 725 },
  ],
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("memory-guard parsing", () => {
  it("adds MemAvailable and SwapFree, in MB", () => {
    expect(parseHeadroomMb(MEMINFO)).toBe(8192);
  });
  it("treats a missing SwapFree as no swap, and a missing MemAvailable as unknown", () => {
    expect(parseHeadroomMb("MemAvailable: 2097152 kB\n")).toBe(2048);
    expect(parseHeadroomMb("MemTotal: 1 kB\n")).toBeUndefined();
  });
  it("reads `full avg10`, not `some`", () => {
    expect(parseStallPercent(PSI)).toBe(12.25);
    expect(parseStallPercent("")).toBeUndefined();
  });
});

describe("parseCgroupHeadroomMb", () => {
  const GB = 1024 ** 3;

  it("is RAM under the limit, page cache it can drop counted as free, plus swap under its limit", () => {
    expect(
      parseCgroupHeadroomMb({
        max: `${4 * GB}\n`,
        current: `${3 * GB}\n`,
        stat: `anon 123\ninactive_file ${GB}\nactive_file 5\n`,
        swapMax: `${6 * GB}\n`,
        swapCurrent: `${GB}\n`,
      }),
    ).toBe((2 + 5) * 1024);
  });

  it("is undefined without a limit, so the host's numbers decide", () => {
    expect(parseCgroupHeadroomMb({ max: "max\n", current: "1000\n" })).toBeUndefined();
    expect(parseCgroupHeadroomMb({})).toBeUndefined();
  });

  it("counts no swap where the cgroup has none, and never goes below zero", () => {
    expect(parseCgroupHeadroomMb({ max: `${GB}`, current: `${2 * GB}` })).toBe(0);
    expect(parseCgroupHeadroomMb({ max: `${2 * GB}`, current: `${GB}`, swapMax: "max" })).toBe(
      1024,
    );
  });
});

describe("lowMemoryMessage", () => {
  it("is quiet when headroom meets the minimum", () => {
    expect(lowMemoryMessage(reader(6144))).toBeUndefined();
  });
  it("names the shortfall and the biggest processes", () => {
    const message = lowMemoryMessage(reader(3000));
    expect(message).toContain("only 3000 MB");
    expect(message).toContain("6144 MB");
    expect(message).toContain("claude 410 MB, next-server 725 MB");
  });
  it("is off when FACTORY_MIN_HEADROOM_MB is 0", () => {
    vi.stubEnv("FACTORY_MIN_HEADROOM_MB", "0");
    expect(lowMemoryMessage(reader(10))).toBeUndefined();
  });
  it("doesn't block where memory can't be read", () => {
    expect(lowMemoryMessage({ read: () => undefined, largest: () => [] })).toBeUndefined();
  });
});

describe("watchMemory", () => {
  function watch(snapshots: Array<[number, number]>) {
    vi.useFakeTimers();
    let i = 0;
    const source: MemoryReader = {
      read: () => {
        const [headroomMb, stallPercent] = snapshots[Math.min(i++, snapshots.length - 1)] as [
          number,
          number,
        ];
        return { headroomMb, stallPercent };
      },
      largest: () => [],
    };
    const trips: string[] = [];
    const stop = watchMemory(source, (why) => trips.push(why), { intervalMs: 1000 });
    return { trips, stop };
  }

  it("trips once when headroom drops under the floor", () => {
    const { trips } = watch([
      [8000, 0],
      [900, 0],
      [500, 0],
    ]);
    vi.advanceTimersByTime(5000);
    expect(trips).toHaveLength(1);
    expect(trips[0]).toContain("900 MB");
  });
  it("trips on sustained memory stall even with headroom left", () => {
    const { trips } = watch([
      [8000, 5],
      [8000, 35],
    ]);
    vi.advanceTimersByTime(3000);
    expect(trips).toHaveLength(1);
    expect(trips[0]).toContain("35%");
  });
  it("stays quiet while memory is fine, and after stop()", () => {
    const quiet = watch([[8000, 1]]);
    vi.advanceTimersByTime(5000);
    expect(quiet.trips).toEqual([]);
    const stopped = watch([[100, 0]]);
    stopped.stop();
    vi.advanceTimersByTime(5000);
    expect(stopped.trips).toEqual([]);
  });
});
