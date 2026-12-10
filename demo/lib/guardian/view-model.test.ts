import { describe, expect, test } from "vitest";
import type {
  GuardianConnection,
  GuardianOverview,
  GuardianProcess,
  HubGuardianReport,
} from "../../../backend/src/guardian/contract.ts";
import { DEFAULT_GUARDIAN_SETTINGS } from "../../../backend/src/guardian/contract.ts";
import { deployedAgents, LOCAL_AGENT_CONFIGS } from "../agents.ts";
import { readDeployment } from "../deployment.ts";
import {
  bytesToGb,
  flaggedRows,
  formatBytes,
  formatCpu,
  formatDuration,
  gbToBytes,
  groupByOwner,
  hubName,
  lastScan,
  newlyFlagged,
  processRows,
  recentEvents,
} from "./view-model.ts";

const GB = 1024 ** 3;

const connection = (overrides: Partial<GuardianConnection> = {}): GuardianConnection => ({
  connection: "#1",
  origin: "agents-teams",
  label: "geo",
  pid: 100,
  startedAt: 0,
  sessionId: "s1",
  turnActive: true,
  ...overrides,
});

const proc = (pid: number, overrides: Partial<GuardianProcess> = {}): GuardianProcess => ({
  key: `${pid}:1`,
  pid,
  ppid: 100,
  startTicks: 1,
  comm: "rg",
  command: "rg foo",
  owner: { origin: "agents-teams", label: "geo", connection: "#1" },
  ageMs: 600_000,
  cpuPercent: 0,
  memoryBytes: GB,
  orphan: false,
  reasons: [],
  ending: false,
  ...overrides,
});

const report = (overrides: Partial<HubGuardianReport> = {}): HubGuardianReport => {
  const processes = overrides.processes ?? [];
  return {
    supported: true,
    settings: DEFAULT_GUARDIAN_SETTINGS,
    scannedAt: 1000,
    scanMs: 3,
    intervalMs: 60_000,
    guarded: [],
    events: [],
    ...overrides,
    processes,
    flagged: processes.filter((p) => p.reasons.length > 0),
  };
};

/** Claude's hub has a teams member with two processes; the factory's hub a builder with one */
const overview = (): GuardianOverview => ({
  settings: DEFAULT_GUARDIAN_SETTINGS,
  saved: true,
  hubs: [
    {
      port: 3003,
      online: true,
      report: report({
        guarded: [connection()],
        processes: [
          proc(10, { memoryBytes: 0.5 * GB }),
          proc(11, { memoryBytes: 3 * GB, reasons: ["stuck"] }),
        ],
        events: [
          {
            at: 500,
            kind: "flagged",
            owner: { origin: "agents-teams", label: "geo", connection: "#1" },
            pid: 11,
            key: "11:1",
            command: "rg foo",
            reasons: ["stuck"],
          },
        ],
        scannedAt: 900,
      }),
    },
    { port: 3005, online: false, error: "not running" },
    {
      port: 3009,
      online: true,
      report: report({
        guarded: [],
        processes: [
          proc(20, {
            comm: "tsc",
            command: "tsc --noEmit",
            owner: { origin: "software-factory", label: "builder", connection: "page-abc" },
            orphan: true,
          }),
        ],
        events: [
          {
            at: 700,
            kind: "killed",
            owner: { origin: "software-factory", label: "builder", connection: "page-abc" },
            pid: 21,
            key: "21:1",
            command: "node hang.js",
            reasons: [],
          },
        ],
      }),
    },
  ],
});

describe("hubName", () => {
  test("the agent each hub runs, by the port of its WebSocket URL", () => {
    expect(hubName(3003)).toBe("Claude Code");
    expect(hubName(3008)).toBe("Agents Teams");
    expect(hubName(3009)).toBe("Software Factory");
    expect(hubName(4444)).toBe("Hub :4444");
  });

  test("deployed, where the browser reaches every hub at /acp/<id>, still by the hub's own port", () => {
    const agents = deployedAgents(
      LOCAL_AGENT_CONFIGS,
      readDeployment({ VITE_ACP_HUB_BASE: "/acp" }),
      { protocol: "https:", host: "aos.newnext.tech" },
    );
    expect(hubName(3003, agents)).toBe("Claude Code");
    expect(hubName(3009, agents)).toBe("Software Factory");
  });
});

describe("rows and groups", () => {
  test("every online hub's processes, each knowing its hub and its open connection", () => {
    const rows = processRows(overview());
    expect(rows.map((r) => [r.id, r.hub, r.connection?.connection ?? null])).toEqual([
      ["3003/10:1", "Claude Code", "#1"],
      ["3003/11:1", "Claude Code", "#1"],
      ["3009/20:1", "Software Factory", null],
    ]);
    expect(processRows(null)).toEqual([]);
  });

  test("grouped by connection: flagged groups first, flagged rows first, then by memory", () => {
    const data = overview();
    const groups = groupByOwner(processRows(data));
    expect(groups.map((g) => [g.id, g.origin, g.label, g.rows.map((r) => r.process.pid)])).toEqual([
      ["3003/#1", "agents-teams", "geo", [11, 10]],
      ["3009/page-abc", "software-factory", "builder", [20]],
    ]);

    // An unflagged group with more memory still goes after a flagged one
    const hub = data.hubs[2];
    if (hub?.online) hub.report.processes[0] = proc(20, { memoryBytes: 30 * GB, reasons: [] });
    expect(groupByOwner(processRows(data))[0]?.label).toBe("geo");
  });

  test("flagged rows, the last scan, and the newest events across hubs", () => {
    expect(flaggedRows(overview()).map((r) => r.process.pid)).toEqual([11]);
    expect(lastScan(overview())).toBe(1000);
    expect(lastScan(null)).toBeNull();
    expect(recentEvents(overview()).map((e) => [e.kind, e.hub])).toEqual([
      ["killed", "Software Factory"],
      ["flagged", "Claude Code"],
    ]);
    expect(recentEvents(overview(), 1)).toHaveLength(1);
  });
});

describe("newlyFlagged", () => {
  test("each flagged process is announced once, and again only if it is flagged anew", () => {
    const seen = new Set<string>();
    const data = overview();
    expect(newlyFlagged(seen, data).map((r) => r.process.pid)).toEqual([11]);
    expect(newlyFlagged(seen, data)).toEqual([]);

    const hub = data.hubs[0];
    if (!hub?.online) throw new Error("hub 3003 is online in the fixture");
    hub.report.processes[0] = proc(10, { reasons: ["hog"] });
    expect(newlyFlagged(seen, data).map((r) => r.process.pid)).toEqual([10]);

    // 11 recovers, then is flagged again: told again
    hub.report.processes[1] = proc(11, { reasons: [] });
    newlyFlagged(seen, data);
    hub.report.processes[1] = proc(11, { reasons: ["stuck"] });
    expect(newlyFlagged(seen, data).map((r) => r.process.pid)).toEqual([11]);
  });
});

describe("numbers", () => {
  test("memory, durations and CPU in the units a person reads", () => {
    expect(formatBytes(6.4 * GB)).toBe("6.4 GB");
    expect(formatBytes(18 * 1024 ** 2)).toBe("18 MB");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(null)).toBe("—");
    expect(formatDuration(42_000)).toBe("42 s");
    expect(formatDuration(23 * 60_000)).toBe("23 min");
    expect(formatDuration(120 * 60_000)).toBe("2 h");
    expect(formatDuration(95 * 60_000)).toBe("1 h 35 min");
    expect(formatCpu(3.14)).toBe("3.1%");
    expect(formatCpu(96)).toBe("96%");
    expect(formatCpu(null)).toBe("—");
  });

  test("the settings field's GB round-trip", () => {
    expect(bytesToGb(2 * GB)).toBe(2);
    expect(bytesToGb(gbToBytes(1.5))).toBe(1.5);
  });
});
