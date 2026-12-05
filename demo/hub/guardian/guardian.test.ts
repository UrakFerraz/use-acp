import { describe, expect, test, vi } from "vitest";
import type { GuardedConnection } from "../hub-core.ts";
import {
  type GuardianOptions,
  guardianEnv,
  ProcessGuardian,
  parseSettingsPatch,
} from "./guardian.ts";
import type { ProcInfo, Snapshot } from "./proc.ts";

const GB = 1024 ** 3;

/**
 * A machine 1000 s after boot:
 *
 *   20 npx claude-agent-acp (the hub's agent: the guarded connection's pid)
 *   └ 21 node …/claude-agent-acp          protected
 *     └ 30 claude (the SDK's CLI)          protected
 *       ├ 40 rg foo        10 min old, 3 GB
 *       └ 41 tsc --noEmit   1 min old
 */
function machine() {
  const procs = new Map<number, ProcInfo>();
  const argv = new Map<number, string[]>();
  const memory = new Map<number, number>();
  const state = { at: 1_000_000, uptimeSec: 1000 };
  const add = (pid: number, ppid: number, ageSec: number, command: string[], bytes = 50e6) => {
    procs.set(pid, {
      pid,
      ppid,
      comm: command[0] as string,
      startTicks: (state.uptimeSec - ageSec) * 100,
      cpuTicks: 0,
    });
    argv.set(pid, command);
    memory.set(pid, bytes);
  };
  add(20, 10, 900, ["npx", "@agentclientprotocol/claude-agent-acp"]);
  add(21, 20, 900, ["node", "/n/.bin/claude-agent-acp"]);
  add(30, 21, 900, ["/usr/local/bin/claude", "-p"]);
  add(40, 30, 600, ["rg", "foo"], 3 * GB);
  add(41, 30, 60, ["node", "node_modules/.bin/tsc", "--noEmit"]);

  let connections: GuardedConnection[] = [
    {
      connection: "#1",
      origin: "agents-teams",
      label: "geo",
      pid: 20,
      startedAt: 0,
      sessionId: "s1",
      turnActive: true,
    },
  ];
  const readSnapshot = vi.fn(
    (): Snapshot => ({ at: state.at, uptimeSec: state.uptimeSec, processes: new Map(procs) }),
  );
  const make = (options: Partial<GuardianOptions> = {}) =>
    new ProcessGuardian({
      guarded: () => connections,
      agentCommand: ["npx", "@agentclientprotocol/claude-agent-acp"],
      supported: true,
      readSnapshot,
      readCmdline: (pid) => argv.get(pid) ?? null,
      readMemory: (pid) => memory.get(pid) ?? null,
      totalMemoryBytes: 16 * GB,
      ...options,
    });
  /** A minute passes; `busy` processes use 30 s of CPU in it */
  const tick = (...busy: number[]) => {
    state.at += 60_000;
    state.uptimeSec += 60;
    for (const pid of busy) {
      const proc = procs.get(pid);
      if (proc) proc.cpuTicks += 3000;
    }
  };
  return {
    procs,
    argv,
    memory,
    add,
    tick,
    make,
    readSnapshot,
    setConnections: (next: GuardedConnection[]) => {
      connections = next;
    },
  };
}

const pids = (views: Array<{ pid: number }>) => views.map((v) => v.pid);

describe("ProcessGuardian.scan", () => {
  test("watches the agent's tool calls, never the agent's own programs", () => {
    const m = machine();
    const report = m.make().scan();
    expect(pids(report.processes)).toEqual([40, 41]);
    expect(report.processes[0]).toMatchObject({
      command: "rg foo",
      owner: { origin: "agents-teams", label: "geo", connection: "#1" },
      ageMs: 600_000,
      cpuPercent: null,
      memoryBytes: 3 * GB,
      orphan: false,
      reasons: [],
    });
    // too young to be measured
    expect(report.processes[1]?.memoryBytes).toBeNull();
    expect(report.guarded).toHaveLength(1);
  });

  test("an old, idle process over the limit is flagged on the next scan, and logged once", () => {
    const m = machine();
    const log = vi.fn();
    const guardian = m.make({ log });
    guardian.scan();
    m.tick();
    const report = guardian.scan();
    expect(report.flagged.map((p) => [p.pid, p.reasons, p.cpuPercent])).toEqual([
      [40, ["stuck"], 0],
    ]);
    expect(report.events).toMatchObject([{ kind: "flagged", pid: 40, reasons: ["stuck"] }]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("flagged pid 40 (stuck)"));

    m.tick();
    expect(guardian.scan().events).toHaveLength(1);
  });

  test("a busy one is left alone until it holds twice the limit", () => {
    const m = machine();
    const guardian = m.make();
    guardian.scan();
    m.tick(40);
    expect(guardian.scan().flagged).toEqual([]);
    m.memory.set(40, 5 * GB);
    m.tick(40);
    const report = guardian.scan();
    expect(report.flagged.map((p) => [p.pid, p.reasons, p.cpuPercent])).toEqual([
      [40, ["hog"], 50],
    ]);
  });

  test("a process its agent left behind is still followed, as an orphan", () => {
    const m = machine();
    const guardian = m.make();
    guardian.scan();
    // The agent and its CLI die; rg is reparented to init, and the connection is gone
    m.procs.delete(20);
    m.procs.delete(21);
    m.procs.delete(30);
    m.procs.delete(41);
    (m.procs.get(40) as ProcInfo).ppid = 1;
    m.setConnections([]);
    m.tick();
    const report = guardian.scan();
    expect(report.processes.map((p) => [p.pid, p.orphan, p.reasons])).toEqual([
      [40, true, ["stuck", "orphan"]],
    ]);
    // tsc ended with its parent: nothing to follow
    expect(report.guarded).toEqual([]);
  });

  test("a reused pid is not mistaken for the process the guardian adopted", () => {
    const m = machine();
    const guardian = m.make();
    guardian.scan();
    m.setConnections([]);
    // 40 exits; an unrelated process gets pid 40
    m.procs.delete(40);
    m.add(40, 1, 1, ["vim"], 8 * GB);
    m.tick();
    const report = guardian.scan();
    expect(pids(report.processes)).toEqual([41]);
    expect(report.processes[0]?.orphan).toBe(true);
  });

  test("with nothing guarded and nothing adopted, /proc isn't read at all", () => {
    const m = machine();
    m.setConnections([]);
    const report = m.make().scan();
    expect(m.readSnapshot).not.toHaveBeenCalled();
    expect(report).toMatchObject({ scannedAt: null, processes: [], flagged: [] });
  });

  test("off, or off Linux, it doesn't scan", () => {
    const m = machine();
    expect(m.make({ settings: { enabled: false } }).scan().processes).toEqual([]);
    const unsupported = m.make({ supported: false }).scan();
    expect(unsupported.supported).toBe(false);
    expect(m.readSnapshot).not.toHaveBeenCalled();
  });

  test("GUARDIAN_PROTECT keeps a process off the list", () => {
    const m = machine();
    const report = m.make({ protect: /^rg / }).scan();
    expect(pids(report.processes)).toEqual([41]);
  });

  test("the group trigger reports everyone measured when together they hold half the RAM", () => {
    const m = machine();
    m.memory.set(40, 1 * GB);
    const guardian = m.make({ totalMemoryBytes: 1.5 * GB });
    guardian.scan();
    m.tick(40);
    expect(guardian.scan().flagged.map((p) => [p.pid, p.reasons])).toEqual([[40, ["group"]]]);
  });
});

describe("ending processes", () => {
  /** A guardian whose signals are recorded, not sent; the kernel's part is played by `exit` */
  function killable(options: Partial<GuardianOptions> = {}) {
    const m = machine();
    const signals: Array<[number, NodeJS.Signals]> = [];
    // rg has a child of its own: 50, under 40
    m.add(50, 40, 600, ["rg", "--files"]);
    const guardian = m.make({
      killGraceMs: 5000,
      signal: (pid, signal) => {
        signals.push([pid, signal]);
      },
      ...options,
    });
    return { m, guardian, signals };
  }

  test("kill ends the process and what's under it, deepest first, then SIGKILLs survivors", () => {
    vi.useFakeTimers();
    try {
      const { m, guardian, signals } = killable();
      guardian.scan();
      const start = (m.procs.get(40) as ProcInfo).startTicks;
      expect(guardian.kill(40, start)).toEqual({ ok: true, pids: [50, 40] });
      expect(signals).toEqual([
        [50, "SIGTERM"],
        [40, "SIGTERM"],
      ]);
      expect(guardian.report().processes.find((p) => p.pid === 40)?.ending).toBe(true);
      expect(guardian.report().events[0]).toMatchObject({
        kind: "killed",
        pid: 40,
        command: "rg foo",
        owner: { label: "geo" },
      });

      // 50 left on SIGTERM; 40 ignored it and gets SIGKILL once the grace period is over
      m.procs.delete(50);
      vi.advanceTimersByTime(5000);
      expect(signals.slice(2)).toEqual([[40, "SIGKILL"]]);
      expect(guardian.report().processes.find((p) => p.pid === 40)?.ending).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a pid the kernel gave to another process in the meantime is not SIGKILLed", () => {
    vi.useFakeTimers();
    try {
      const { m, guardian, signals } = killable();
      guardian.scan();
      guardian.kill(40, (m.procs.get(40) as ProcInfo).startTicks);
      m.procs.delete(40);
      m.procs.delete(50);
      m.add(40, 1, 1, ["vim"]);
      vi.advanceTimersByTime(5000);
      expect(signals.filter(([, signal]) => signal === "SIGKILL")).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("only what it watches, and only while the pid is the same process", () => {
    const { m, guardian, signals } = killable();
    guardian.scan();
    const start = (m.procs.get(40) as ProcInfo).startTicks;
    // a start time that doesn't match: not this process
    expect(guardian.kill(40, start + 1)).toEqual({ ok: false, reason: "not-watched" });
    // the agent's own programs, and its root, are never watched
    expect(guardian.kill(30, (m.procs.get(30) as ProcInfo).startTicks)).toEqual({
      ok: false,
      reason: "not-watched",
    });
    expect(guardian.kill(20, (m.procs.get(20) as ProcInfo).startTicks)).toMatchObject({
      ok: false,
    });
    // watched once, gone now
    m.procs.delete(40);
    expect(guardian.kill(40, start)).toEqual({ ok: false, reason: "gone" });
    expect(signals).toEqual([]);
  });

  test("auto-kill, when on, ends the idle stuck process and nothing busy", () => {
    const { m, guardian, signals } = killable({ settings: { autoKill: true } });
    m.memory.set(41, 4.5 * GB);
    (m.procs.get(41) as ProcInfo).startTicks -= 600 * 100; // old enough to be judged
    guardian.scan();
    expect(signals).toEqual([]); // no CPU reading yet: nothing is known to be idle
    m.tick(41); // tsc is busy, and holds over twice the limit: a hog, but not ended
    const report = guardian.scan();
    expect(report.flagged.map((p) => [p.pid, p.reasons])).toEqual([
      [40, ["stuck"]],
      [41, ["hog"]],
    ]);
    expect(signals).toEqual([
      [50, "SIGTERM"],
      [40, "SIGTERM"],
    ]);
    expect(report.events[0]).toMatchObject({ kind: "auto-killed", pid: 40 });
    // the next scan doesn't end it twice
    m.tick(41);
    guardian.scan();
    expect(signals).toHaveLength(2);
  });

  test("auto-kill leaves a process flagged only for the group alone", () => {
    const { m, guardian, signals } = killable({
      settings: { autoKill: true },
      totalMemoryBytes: 4 * GB,
    });
    m.memory.set(40, 1.5 * GB);
    m.memory.set(50, 1.5 * GB);
    guardian.scan();
    m.tick();
    expect(guardian.scan().flagged.map((p) => p.reasons)).toEqual([["group"], ["group"]]);
    expect(signals).toEqual([]);
  });

  test("off by default", () => {
    const { m, guardian, signals } = killable();
    guardian.scan();
    m.tick();
    expect(guardian.scan().flagged).toHaveLength(1);
    expect(signals).toEqual([]);
  });
});

describe("interrupt and settings", () => {
  test("interrupt asks the hub to stop the connection's turn, and records it", () => {
    const m = machine();
    const interrupt = vi.fn(() => ({ ok: true as const, sessionId: "s1" }));
    const guardian = m.make({ interrupt });
    expect(guardian.interrupt("#1")).toEqual({ ok: true, sessionId: "s1" });
    expect(interrupt).toHaveBeenCalledWith("#1");
    expect(guardian.report().events[0]).toMatchObject({
      kind: "interrupted",
      pid: 20,
      key: null,
      owner: { origin: "agents-teams", label: "geo", connection: "#1" },
    });
    // a connection it doesn't guard never reaches the hub
    expect(guardian.interrupt("#9")).toEqual({ ok: false, reason: "unknown-connection" });
    expect(interrupt).toHaveBeenCalledTimes(1);
  });

  test("a refused interrupt isn't recorded", () => {
    const m = machine();
    const guardian = m.make({ interrupt: () => ({ ok: false, reason: "no-turn" }) });
    expect(guardian.interrupt("#1")).toEqual({ ok: false, reason: "no-turn" });
    expect(guardian.report().events).toEqual([]);
  });

  test("settings change what the next scan flags; off forgets the last scan", () => {
    const m = machine();
    const guardian = m.make();
    guardian.scan();
    m.tick();
    expect(guardian.scan().flagged).toHaveLength(1);
    guardian.updateSettings({ memoryLimitBytes: 8 * GB });
    m.tick();
    expect(guardian.scan().flagged).toEqual([]);
    expect(guardian.updateSettings({ enabled: false })).toMatchObject({ enabled: false });
    expect(guardian.report().processes).toEqual([]);
  });

  test("a settings change is checked field by field", () => {
    expect(parseSettingsPatch({ autoKill: true, minAgeMs: 0 })).toEqual({
      autoKill: true,
      minAgeMs: 0,
    });
    expect(() => parseSettingsPatch({ autoKill: "yes" })).toThrow(/autoKill must be true or false/);
    expect(() => parseSettingsPatch({ memoryLimitBytes: -1 })).toThrow(/0 or more/);
    expect(() => parseSettingsPatch({ memoryLimit: 1 })).toThrow(/unknown setting "memoryLimit"/);
    expect(() => parseSettingsPatch([])).toThrow(/JSON object/);
  });
});

describe("guardianEnv", () => {
  test("reads the settings a hub can start with", () => {
    expect(
      guardianEnv({
        GUARDIAN_ENABLED: "0",
        GUARDIAN_MEMORY_LIMIT_MB: "512",
        GUARDIAN_MIN_AGE: "90s",
        GUARDIAN_INTERVAL: "15s",
        GUARDIAN_PROTECT: "vite|next dev",
      }),
    ).toEqual({
      settings: { enabled: false, memoryLimitBytes: 512 * 1024 * 1024, minAgeMs: 90_000 },
      protect: /vite|next dev/,
      intervalMs: 15_000,
    });
    expect(guardianEnv({})).toEqual({ settings: {}, protect: undefined, intervalMs: undefined });
  });
  test("a bad value is an error at startup", () => {
    expect(() => guardianEnv({ GUARDIAN_MEMORY_LIMIT_MB: "lots" })).toThrow(/MEMORY_LIMIT_MB/);
    expect(() => guardianEnv({ GUARDIAN_MIN_AGE: "soon" })).toThrow(/not a duration/);
  });
});
