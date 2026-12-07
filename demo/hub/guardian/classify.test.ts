import { describe, expect, test } from "vitest";
import {
  ageMs,
  cpuPercent,
  DEFAULT_SETTINGS,
  descendants,
  executables,
  flag,
  goneKeys,
  isProtected,
  type Observed,
  type Owner,
  orphansOf,
  processKey,
  programNames,
  protectedTokens,
  reasonsFor,
} from "./classify.ts";
import type { ProcInfo } from "./proc.ts";

const GB = 1024 ** 3;
const MIN = 60_000;

const proc = (pid: number, ppid: number, startTicks = 1000, comm = "x"): ProcInfo => ({
  pid,
  ppid,
  comm,
  startTicks,
  cpuTicks: 0,
});
const table = (...procs: ProcInfo[]) => new Map(procs.map((p) => [p.pid, p]));

const owner: Owner = { origin: "software-factory", label: "builder", connection: "#1" };

const observed = (overrides: Partial<Observed> = {}): Observed => ({
  key: "500:1000",
  pid: 500,
  ppid: 400,
  startTicks: 1000,
  comm: "search",
  argv: ["search"],
  owner,
  ageMs: 10 * MIN,
  cpuPercent: 0,
  memoryBytes: 3 * GB,
  orphan: false,
  ...overrides,
});

describe("descendants", () => {
  // 1 ─ 10 (hub) ─ 20 (agent) ┬ 30 (bash) ─ 40 (rg)
  //                           └ 31 (tsc)
  //       11 (unrelated)
  const processes = table(
    proc(1, 0),
    proc(10, 1),
    proc(11, 1),
    proc(20, 10),
    proc(30, 20),
    proc(31, 20),
    proc(40, 30),
  );

  test("everything under the root, nearest first, without the root", () => {
    expect(descendants(20, processes).map((p) => p.pid)).toEqual([30, 31, 40]);
  });
  test("a leaf has none, and an unknown pid has none", () => {
    expect(descendants(40, processes)).toEqual([]);
    expect(descendants(999, processes)).toEqual([]);
  });
  test("a cycle in a broken table doesn't loop forever", () => {
    const broken = table(proc(5, 6), proc(6, 5));
    expect(descendants(5, broken).map((p) => p.pid)).toEqual([6]);
  });
});

describe("age and CPU", () => {
  test("age is uptime minus start, in ms", () => {
    // started 50 s after boot, now 110 s after boot
    expect(ageMs(proc(1, 0, 5000), { uptimeSec: 110 })).toBe(60_000);
  });

  test("CPU is the rate between two scans, not the lifetime average", () => {
    // 30 s of CPU over a 60 s scan gap: half a core
    expect(cpuPercent({ cpuTicks: 100_000, at: 0 }, { cpuTicks: 103_000, at: 60_000 })).toBe(50);
    // a process that burned a lot of CPU and then stalled reads as stalled
    expect(cpuPercent({ cpuTicks: 900_000, at: 0 }, { cpuTicks: 900_000, at: 60_000 })).toBe(0);
  });

  test("CPU is unknown on the first sighting", () => {
    expect(cpuPercent(undefined, { cpuTicks: 5, at: 1 })).toBeNull();
  });
});

describe("protected processes", () => {
  test("what a command line runs, through launchers and shells", () => {
    expect(executables(["node", "/x/node_modules/.bin/claude-agent-acp"])).toEqual([
      "node",
      "/x/node_modules/.bin/claude-agent-acp",
    ]);
    expect(executables(["npm", "exec", "--yes", "@scope/pkg"])).toEqual(["npm", "@scope/pkg"]);
    expect(executables(["/bin/sh", "-c", "claude-agent-acp --flag"])).toEqual([
      "/bin/sh",
      "claude-agent-acp",
    ]);
    expect(executables(["bash", "-lc", "rg foo"])).toEqual(["bash", "rg"]);
    expect(executables(["rg", "foo"])).toEqual(["rg"]);
    // A quoted first word, and a title npm rewrote into one string
    expect(executables(["sh", "-c", '"serena"', "mcp"])).toEqual(["sh", "serena"]);
    expect(executables(["npm exec serena-agent@1.2.0 mcp"])).toEqual(["npm", "serena-agent@1.2.0"]);
  });

  test("the names a program goes by", () => {
    expect(programNames("@scope/pkg@1.2.3")).toEqual(["@scope/pkg"]);
    expect(programNames("serena-agent@1.2.0")).toEqual(["serena-agent"]);
    expect(programNames("rg")).toEqual(["rg"]);
    expect(programNames("/n/node_modules/@anthropic-ai/claude-agent-sdk/cli.js")).toEqual([
      "cli.js",
      "@anthropic-ai/claude-agent-sdk",
    ]);
    expect(programNames("/x/node_modules/typescript/bin/tsc")).toEqual(["tsc", "typescript"]);
    expect(programNames("/n/node_modules/.bin/claude-agent-acp")).toEqual(["claude-agent-acp"]);
    expect(programNames("/tmp/claude-1000/x.ts")).toEqual(["x.ts"]);
  });

  test("tokens come from what the hub's command runs, never its arguments", () => {
    expect(protectedTokens(["npx", "@agentclientprotocol/claude-agent-acp"])).toEqual([
      "claude-agent-acp",
    ]);
    expect(protectedTokens(["npx", "@agentclientprotocol/codex-acp@1.13.0"])).toEqual([
      "codex-acp",
    ]);
    expect(protectedTokens(["opencode", "acp"])).toEqual(["opencode"]);
    expect(
      protectedTokens(["node", "demo/agy-acp/index.ts", "--workspace", "/home/u/repo"]),
    ).toEqual(["demo/agy-acp/index.ts"]);
  });

  test("the agent, its SDK CLI and MCP servers are protected; tool calls are not", () => {
    const tokens = protectedTokens(["npx", "@agentclientprotocol/claude-agent-acp"]);
    expect(isProtected(["node", "/n/.bin/claude-agent-acp"], tokens)).toBe(true);
    expect(
      isProtected(["node", "/n/@anthropic-ai/claude-agent-sdk/cli.js", "--output-format"], tokens),
    ).toBe(true);
    expect(isProtected(["/usr/local/bin/claude", "-p"], tokens)).toBe(true);
    expect(isProtected(["npx", "@modelcontextprotocol/server-filesystem"], tokens)).toBe(true);

    expect(isProtected(["rg", "claude-agent-acp", "."], tokens)).toBe(false);
    expect(isProtected(["node", "node_modules/.bin/tsc", "--noEmit"], tokens)).toBe(false);
    expect(isProtected(["bash", "-c", "pnpm test"], tokens)).toBe(false);
  });

  test("an MCP server is protected however it is started, each process of its chain", () => {
    const tokens = protectedTokens(["opencode", "acp"]);
    // An MCP server as it runs on a real machine: npm rewrote its title into one string
    expect(isProtected(["npm exec serena-agent@1.2.0 mcp"], tokens)).toBe(true);
    expect(isProtected(["sh", "-c", '"serena"', "mcp"], tokens)).toBe(true);
    expect(isProtected(["node", "/h/.npm/_npx/ad9a/node_modules/.bin/serena", "mcp"], tokens)).toBe(
      true,
    );
    expect(isProtected(["sh", "-c", "serena mcp"], tokens)).toBe(true);
    expect(
      isProtected(
        ["uvx", "--from", "git+https://github.com/oraios/serena", "serena", "start-mcp-server"],
        tokens,
      ),
    ).toBe(true);
    expect(
      isProtected(["/h/.pencil/mcp/ide/out/mcp-server-linux-x64", "--app", "ide"], tokens),
    ).toBe(true);
    expect(isProtected(["node", "/r/demo/newio-connector/mcp-server.ts"], tokens)).toBe(true);
    expect(isProtected(["npx", "-y", "@playwright/mcp@latest"], tokens)).toBe(true);
    expect(
      isProtected(
        ["node", "/n/node_modules/@modelcontextprotocol/server-filesystem/dist/index.js"],
        tokens,
      ),
    ).toBe(true);
  });

  test("programs are matched by name, never by the folders around them", () => {
    const opencode = protectedTokens(["opencode", "acp"]);
    expect(isProtected(["/home/u/.opencode/bin/opencode", "acp"], opencode)).toBe(true);
    expect(isProtected(["node", "/home/u/dev/opencode-plugin/build.js"], opencode)).toBe(false);
    // A project folder named for MCP or Claude doesn't protect the tools run in it
    expect(
      isProtected(["node", "/home/u/dev/serena-mcp/node_modules/.bin/vitest", "run"], opencode),
    ).toBe(false);
    expect(isProtected(["/home/u/dev/claude-code-notes/node_modules/.bin/tsc"], opencode)).toBe(
      false,
    );
    expect(isProtected(["node", "/tmp/claude-1000/s/x/script.ts"], opencode)).toBe(false);
    // Arguments that are paths or test files aren't MCP servers
    expect(isProtected(["vitest", "run", "src/mcp/server.test.ts"], opencode)).toBe(false);
    expect(
      isProtected(["node", "--test", "demo/newio-connector/mcp-server.test.ts"], opencode),
    ).toBe(false);
    // The agent's own script is matched by its path, wherever the hub was started
    const agy = protectedTokens(["node", "demo/agy-acp/index.ts", "--workspace", "/repo"]);
    expect(isProtected(["node", "/home/u/use-acp/demo/agy-acp/index.ts"], agy)).toBe(true);
    expect(isProtected(["node", "/home/u/use-acp/demo/other/index.ts"], agy)).toBe(false);
  });

  test("the workspace path in the hub's command doesn't protect tools run there", () => {
    const tokens = protectedTokens(["node", "demo/agy-acp/index.ts", "--workspace", "/repo"]);
    expect(isProtected(["rg", "foo", "/repo"], tokens)).toBe(false);
  });

  test("GUARDIAN_PROTECT matches the whole command line", () => {
    expect(isProtected(["node", "dev-server.js", "--port", "5173"], [], /--port 5173/)).toBe(true);
  });
});

describe("adoption", () => {
  const processes = table(proc(500, 1, 1000), proc(600, 1, 7777));

  test("an adopted process alive outside every guarded tree is an orphan", () => {
    const adopted = new Map([["500:1000", owner]]);
    expect(orphansOf(adopted, { processes }, new Set()).map((o) => o.proc.pid)).toEqual([500]);
  });

  test("one still under its agent is not", () => {
    const adopted = new Map([["500:1000", owner]]);
    expect(orphansOf(adopted, { processes }, new Set(["500:1000"]))).toEqual([]);
  });

  test("a reused pid is neither an orphan nor kept", () => {
    // 600 was adopted when it started at tick 1000; the 600 alive now started at 7777
    const adopted = new Map([
      ["600:1000", owner],
      ["700:1000", owner],
      ["500:1000", owner],
    ]);
    expect(orphansOf(adopted, { processes }, new Set()).map((o) => o.proc.pid)).toEqual([500]);
    expect(goneKeys(adopted, { processes })).toEqual(["600:1000", "700:1000"]);
  });

  test("processKey is pid and start time", () => {
    expect(processKey(proc(42, 1, 99))).toBe("42:99");
  });
});

describe("flags", () => {
  const settings = DEFAULT_SETTINGS;

  test("stuck: old, over the limit, idle", () => {
    expect(reasonsFor(observed(), settings)).toEqual(["stuck"]);
  });

  test("young processes are never flagged, whatever they hold", () => {
    expect(
      reasonsFor(observed({ ageMs: 4 * MIN, memoryBytes: 30 * GB, orphan: true }), settings),
    ).toEqual([]);
  });

  test("busy and over the limit is fine; busy and over twice the limit is a hog", () => {
    expect(reasonsFor(observed({ cpuPercent: 96 }), settings)).toEqual([]);
    expect(reasonsFor(observed({ cpuPercent: 96, memoryBytes: 4 * GB }), settings)).toEqual([
      "hog",
    ]);
    expect(reasonsFor(observed({ cpuPercent: 0, memoryBytes: 4 * GB }), settings)).toEqual([
      "stuck",
      "hog",
    ]);
  });

  test("not stuck on its first scan, when its CPU is unknown", () => {
    expect(reasonsFor(observed({ cpuPercent: null }), settings)).toEqual([]);
  });

  test("an orphan is flagged however little it holds", () => {
    expect(
      reasonsFor(observed({ orphan: true, memoryBytes: 1024, cpuPercent: 0 }), settings),
    ).toEqual(["orphan"]);
  });

  test("group: together over half the machine, each measured process is reported", () => {
    const small = [
      observed({ key: "1:1", pid: 1, memoryBytes: 1.5 * GB, cpuPercent: 50 }),
      observed({ key: "2:1", pid: 2, memoryBytes: 1.5 * GB, cpuPercent: 50 }),
      observed({ key: "3:1", pid: 3, memoryBytes: null, ageMs: MIN }),
    ];
    expect(flag(small, settings, 16 * GB)).toEqual([]);
    const flagged = flag(small, settings, 4 * GB);
    expect(flagged.map((f) => [f.pid, f.reasons])).toEqual([
      [1, ["group"]],
      [2, ["group"]],
    ]);
  });

  test("nothing is flagged when the guardian is off", () => {
    expect(flag([observed()], { ...settings, enabled: false }, 16 * GB)).toEqual([]);
  });
});
