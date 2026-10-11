import { describe, expect, test } from "vitest";
import {
  type ClaudeContextReport,
  contextGrid,
  parseContextReport,
  parseTokenFigure,
  savedContextReport,
} from "./claude-context.js";

// What `/context` answered on a real session, with the long lists cut to a few rows
const REPORT = `## Context Usage

**Model:** claude-opus-5-5  
**Tokens:** 250.3k / 1m (25%)

### Estimated usage by category

| Category | Tokens | Percentage |
|----------|--------|------------|
| System prompt | 3.5k | 0.3% |
| System tools | 13.9k | 1.4% |
| MCP server instructions | 852 | 0.1% |
| MCP tools (deferred) | 5.4k | 0.5% |
| System tools (deferred) | 23.3k | 2.3% |
| Custom agents | 1.3k | 0.1% |
| Memory files | 325 | 0.0% |
| Skills | 9.8k | 1.0% |
| Messages | 220.5k | 22.1% |
| Free space | 716.7k | 71.7% |
| Autocompact buffer | 33k | 3.3% |

### MCP Tools

| Tool | Server | Tokens |
|------|--------|--------|
| mcp__claude_ai_Claude_Docs__batch | claude_ai_Claude_Docs | 176 |
| mcp__pencil__execute | pencil | 713 |

### Custom Agents

| Agent Type | Source | Tokens |
|------------|--------|--------|
| geo-ai-visibility | User | 114 |
| hackathon-ai-strategist | Project | 878 |

### Memory Files

| Type | Path | Tokens |
|------|------|--------|
| Project | /home/urak/dev/use-acp/CLAUDE.md | 180 |
| AutoMem | /home/urak/.claude/projects/-home-urak-dev-use-acp/memory/MEMORY.md | 145 |

### Skills

| Skill | Source | Tokens |
|-------|--------|--------|
| computer-use | User | ~180 |
| move | Project | < 20 |
| airtable:sales-ops | Plugin (airtable) | ~260 |
`;

describe("parseTokenFigure", () => {
  test("reads the figures the way /context prints them", () => {
    expect(parseTokenFigure("3.5k")).toBe(3500);
    expect(parseTokenFigure("1m")).toBe(1_000_000);
    expect(parseTokenFigure("852")).toBe(852);
    expect(parseTokenFigure("1,204")).toBe(1204);
    expect(parseTokenFigure("~190")).toBe(190);
    expect(parseTokenFigure("< 20")).toBe(20);
    expect(parseTokenFigure("33k tokens")).toBe(33_000);
  });

  test("is null for what is not a count", () => {
    expect(parseTokenFigure("")).toBeNull();
    expect(parseTokenFigure("Tokens")).toBeNull();
    expect(parseTokenFigure("n/a")).toBeNull();
  });
});

describe("parseContextReport", () => {
  test("reads the totals and every category, telling free space, buffer and deferred apart", () => {
    const report = parseContextReport(REPORT);
    expect(report).toMatchObject({
      model: "claude-opus-5-5",
      usedTokens: 250_300,
      maxTokens: 1_000_000,
      percent: 25,
    });
    expect(report?.categories).toHaveLength(11);
    expect(report?.categories[0]).toEqual({
      name: "System prompt",
      tokens: 3500,
      text: "3.5k",
      percent: 0.3,
      kind: "used",
    });
    const kinds = Object.fromEntries(report?.categories.map((c) => [c.name, c.kind]) ?? []);
    expect(kinds).toMatchObject({
      Messages: "used",
      "MCP tools (deferred)": "deferred",
      "System tools (deferred)": "deferred",
      "Free space": "free",
      "Autocompact buffer": "buffer",
    });
  });

  test("reads the lists behind the categories, keeping a figure as it was printed", () => {
    const report = parseContextReport(REPORT);
    expect(report?.mcpTools).toEqual([
      {
        name: "mcp__claude_ai_Claude_Docs__batch",
        server: "claude_ai_Claude_Docs",
        tokens: 176,
        text: "176",
      },
      { name: "mcp__pencil__execute", server: "pencil", tokens: 713, text: "713" },
    ]);
    expect(report?.agents.map((a) => [a.name, a.source, a.tokens])).toEqual([
      ["geo-ai-visibility", "User", 114],
      ["hackathon-ai-strategist", "Project", 878],
    ]);
    expect(report?.memoryFiles[0]).toMatchObject({
      type: "Project",
      path: "/home/urak/dev/use-acp/CLAUDE.md",
      tokens: 180,
    });
    expect(report?.skills.map((s) => [s.name, s.source, s.tokens, s.text])).toEqual([
      ["computer-use", "User", 180, "~180"],
      ["move", "Project", 20, "< 20"],
      ["airtable:sales-ops", "Plugin (airtable)", 260, "~260"],
    ]);
  });

  test("a section the report leaves out is an empty list, and an unknown one is ignored", () => {
    const lean = `${REPORT.slice(0, REPORT.indexOf("### MCP Tools"))}### Plugins\n\n| Plugin | Tokens |\n|---|---|\n| x | 5 |\n`;
    const report = parseContextReport(lean);
    expect(report?.categories).toHaveLength(11);
    expect(report).toMatchObject({ mcpTools: [], agents: [], memoryFiles: [], skills: [] });
  });

  test("takes the first report when the agent sends it twice, with text around it", () => {
    const report = parseContextReport(`Here you go.\n\n${REPORT}${REPORT}\n\n`);
    expect(report?.categories).toHaveLength(11);
    expect(report?.skills).toHaveLength(3);
  });

  test("is null for text that is not a report", () => {
    expect(parseContextReport("")).toBeNull();
    expect(parseContextReport("I looked at the context usage and it seems fine.")).toBeNull();
    // The heading alone, with no totals or categories under it
    expect(parseContextReport("## Context Usage\n\nNothing to show.")).toBeNull();
  });
});

describe("contextGrid", () => {
  const report = parseContextReport(REPORT) as ClaudeContextReport;
  const count = (cells: ReturnType<typeof contextGrid>, kind: string) =>
    cells.filter((c) => c.kind === kind).length;

  test("fills the window's share, keeps the buffer at the end and leaves the rest free", () => {
    const cells = contextGrid(report);
    expect(cells).toHaveLength(200);
    // 33k of 1m is 6.6 squares; messages are 220.5k, 44 squares
    expect(count(cells, "buffer")).toBe(7);
    expect(cells.slice(-7).every((c) => c.kind === "buffer")).toBe(true);
    const messages = report.categories.findIndex((c) => c.name === "Messages");
    expect(cells.filter((c) => c.kind === "used" && c.category === messages)).toHaveLength(44);
    expect(count(cells, "used") + count(cells, "free") + count(cells, "buffer")).toBe(200);
  });

  test("gives a small category one square, and a deferred one none", () => {
    const cells = contextGrid(report);
    const squares = (name: string) => {
      const index = report.categories.findIndex((c) => c.name === name);
      return cells.filter((c) => c.kind === "used" && c.category === index).length;
    };
    expect(squares("Memory files")).toBe(1);
    expect(squares("System tools (deferred)")).toBe(0);
    // Used squares stay in the report's order
    const order = cells.flatMap((c) => (c.kind === "used" ? [c.category] : []));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test("a window that is over full has no free squares and never more than the grid", () => {
    const full = {
      ...report,
      categories: report.categories.map((c) =>
        c.name === "Messages" ? { ...c, tokens: 2_000_000 } : c,
      ),
    };
    const cells = contextGrid(full, 50);
    expect(cells).toHaveLength(50);
    expect(count(cells, "free")).toBe(0);
    expect(contextGrid({ ...report, maxTokens: 0 })).toEqual([]);
  });
});

describe("savedContextReport", () => {
  const report = parseContextReport(REPORT) as ClaudeContextReport;

  test("reads back a report that went through JSON as it was", () => {
    expect(savedContextReport(JSON.parse(JSON.stringify(report)))).toEqual(report);
  });

  test("keeps what is sound of a damaged one, and is null when the core is gone", () => {
    const damaged = {
      ...report,
      model: 7,
      skills: "lost",
      mcpTools: [...report.mcpTools, { name: "half" }],
      categories: [...report.categories, { name: "Odd", tokens: 1, text: "1", kind: "weird" }],
    };
    const read = savedContextReport(damaged);
    expect(read).toMatchObject({ model: null, skills: [] });
    expect(read?.mcpTools).toHaveLength(report.mcpTools.length);
    expect(read?.categories).toHaveLength(report.categories.length);

    expect(savedContextReport(null)).toBeNull();
    expect(savedContextReport("## Context Usage")).toBeNull();
    expect(savedContextReport({ ...report, categories: [] })).toBeNull();
    expect(savedContextReport({ ...report, usedTokens: "13.4k" })).toBeNull();
  });
});
