import { spawn } from "node:child_process";
import { describe, expect, test } from "vitest";
import { descendants } from "./classify.ts";
import {
  PROC_SUPPORTED,
  parseMemoryBytes,
  parseStat,
  readCmdline,
  readMemoryBytes,
  readSnapshot,
} from "./proc.ts";

describe("parseStat", () => {
  test("reads pid, ppid, name, start time and CPU ticks", () => {
    const line =
      "29797 (cat) R 29792 29797 29792 0 -1 4194304 101 0 0 0 7 3 0 0 20 0 1 0 1295761 3362816 410 18446744073709551615";
    expect(parseStat(line)).toEqual({
      pid: 29797,
      ppid: 29792,
      comm: "cat",
      startTicks: 1295761,
      cpuTicks: 10,
    });
  });

  test("a name with spaces and parentheses doesn't shift the fields", () => {
    const line = "42 (tsc (watch) x) S 7 42 42 0 -1 0 0 0 0 0 100 50 0 0 20 0 1 0 900 0 0";
    expect(parseStat(line)).toMatchObject({
      pid: 42,
      ppid: 7,
      comm: "tsc (watch) x",
      cpuTicks: 150,
    });
  });

  test("garbage is null", () => {
    expect(parseStat("")).toBeNull();
    expect(parseStat("12 (x) S")).toBeNull();
  });
});

describe("parseMemoryBytes", () => {
  test("resident plus swap", () => {
    const status = "Name:\tsearch\nVmRSS:\t    2048 kB\nVmSwap:\t    1024 kB\n";
    expect(parseMemoryBytes(status)).toBe(3072 * 1024);
  });
  test("a zombie reports neither", () => {
    expect(parseMemoryBytes("Name:\tz\nState:\tZ (zombie)\n")).toBeNull();
  });
});

describe.skipIf(!PROC_SUPPORTED)("the real /proc", () => {
  test("finds this process, and a child it starts under it", async () => {
    const child = spawn("sleep", ["30"], { stdio: "ignore" });
    try {
      await new Promise((resolve) => child.once("spawn", resolve));
      const snapshot = readSnapshot();
      const self = snapshot.processes.get(process.pid);
      expect(self?.ppid).toBe(process.ppid);
      expect(snapshot.uptimeSec).toBeGreaterThan(0);

      const under = descendants(process.pid, snapshot.processes).map((p) => p.pid);
      expect(under).toContain(child.pid);
      expect(readCmdline(child.pid as number)).toEqual(["sleep", "30"]);
      expect(readMemoryBytes(child.pid as number)).toBeGreaterThan(0);
    } finally {
      child.kill();
    }
  });

  test("a pid that doesn't exist reads as nothing", () => {
    expect(readCmdline(2 ** 30)).toBeNull();
    expect(readMemoryBytes(2 ** 30)).toBeNull();
  });
});
