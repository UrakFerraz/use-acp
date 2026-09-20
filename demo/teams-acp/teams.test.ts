import { describe, expect, it } from "vitest";
import { gatewayFromOpencode, parseJsonc } from "./config.ts";
import {
  MEMBERS,
  membersOf,
  memberTask,
  notePath,
  systemPrompt,
  TEAMS,
  type TeamSpec,
  teamById,
  teamConfigOptions,
  toolCallTitle,
  toolNameFor,
  toolOutputText,
} from "./teams.ts";

describe("teams", () => {
  it("resolves a team's members in order, skipping unknown ids", () => {
    const pair = teamById("pair");
    expect(pair && membersOf(pair).map((m) => m.id)).toEqual(["opencode", "claude"]);
    expect(membersOf({ ...(pair as NonNullable<typeof pair>), memberIds: ["nope"] })).toEqual([]);
  });

  it("only names members that exist", () => {
    const ids = new Set(MEMBERS.map((m) => m.id));
    for (const team of TEAMS) {
      for (const id of team.memberIds) expect(ids).toContain(id);
    }
  });

  it("offers every team in the picker, with the current one selected", () => {
    const [option] = teamConfigOptions("full-team");
    expect(option).toMatchObject({ id: "team", category: "team", currentValue: "full-team" });
    expect(option?.type === "select" && option.options.map((o) => "value" in o && o.value)).toEqual(
      TEAMS.map((t) => t.id),
    );
  });

  it("builds tool names that a model can call", () => {
    expect(toolNameFor("opencode")).toBe("ask_opencode");
    expect(toolNameFor("my agent-1")).toBe("ask_my_agent_1");
  });

  it("files each answer under the shared notes with a stable order", () => {
    expect(notePath("claude", 1)).toBe("/notes/claude-01.md");
    expect(notePath("claude", 12)).toBe("/notes/claude-12.md");
  });

  it("tells the supervisor which tool reaches which member", () => {
    const team = teamById("pair");
    const prompt = systemPrompt(
      team as NonNullable<typeof team>,
      membersOf(team as NonNullable<typeof team>),
    );
    expect(prompt).toContain("ask_opencode: OpenCode");
    expect(prompt).toContain("ask_claude: Claude Code");
    expect(prompt).toContain("SAME message");
    expect(prompt).not.toContain("ask_agy");
  });
});

describe("gateway config", () => {
  it("reads the gateway opencode uses, comments and all", () => {
    const raw = `{
      // the gateway
      "provider": {
        "omniroute": { "options": { "baseURL": "http://localhost:20128/v1", "apiKey": "k" } }
      }
    }`;
    expect(gatewayFromOpencode(parseJsonc(raw))).toEqual({
      baseURL: "http://localhost:20128/v1",
      apiKey: "k",
    });
  });

  it("keeps // inside strings", () => {
    const parsed = parseJsonc('{"url": "http://a//b", "x": 1}') as Record<string, unknown>;
    expect(parsed.url).toBe("http://a//b");
  });

  it("returns nothing when the provider or its key is missing", () => {
    expect(gatewayFromOpencode({ provider: {} })).toBeUndefined();
    expect(
      gatewayFromOpencode({ provider: { omniroute: { options: { baseURL: "http://x" } } } }),
    ).toBeUndefined();
    expect(gatewayFromOpencode(undefined)).toBeUndefined();
  });
});

describe("supervisor tool calls", () => {
  it("titles a call with its main argument, not raw JSON", () => {
    expect(toolCallTitle("read_file", '{"file_path":"/notes/claude-01.md","limit":50}')).toBe(
      "read_file: /notes/claude-01.md",
    );
    expect(toolCallTitle("ls", "")).toBe("ls");
    expect(toolCallTitle("ls", '{"limit":50}')).toBe("ls");
    expect(toolCallTitle("grep", "needle")).toBe("grep: needle");
  });

  it("reads the text out of a LangChain tool result", () => {
    expect(toolOutputText("plain")).toBe("plain");
    expect(toolOutputText({ content: "file body" })).toBe("file body");
    expect(toolOutputText({ kwargs: { content: "serialized body" } })).toBe("serialized body");
    expect(
      toolOutputText({
        content: [
          { type: "text", text: "a" },
          { type: "text", text: "b" },
        ],
      }),
    ).toBe("a\nb");
    expect(toolOutputText(undefined)).toBe("");
  });
});

describe("GEO Audit team", () => {
  const geo = teamById("geo-audit");

  it("fields one member per GEO dimension, all on Claude Code", () => {
    const members = membersOf(geo as NonNullable<typeof geo>);
    expect(members.map((m) => m.id)).toEqual([
      "geo-visibility",
      "geo-platform",
      "geo-technical",
      "geo-content",
      "geo-schema",
    ]);
    // The GEO skills and subagents only exist inside Claude Code
    expect(new Set(members.map((m) => m.wsUrl))).toEqual(new Set(["ws://localhost:3003/message"]));
  });

  it("turns on the scoring and report tools, and briefs the supervisor", () => {
    expect(geo?.geo).toBe(true);
    const prompt = systemPrompt(
      geo as NonNullable<typeof geo>,
      membersOf(geo as NonNullable<typeof geo>),
    );
    expect(prompt).toContain("geo_score");
    expect(prompt).toContain("save_report");
    expect(prompt).toContain("ONE message");
  });

  it("does not brief the plain coding teams", () => {
    const pair = teamById("pair");
    expect(pair?.instructions).toBeUndefined();
    expect(pair?.geo).toBeUndefined();
    expect(systemPrompt(pair as NonNullable<typeof pair>, [])).not.toContain("geo_score");
  });
});

describe("memberTask", () => {
  it("puts a member's standing brief before the task", () => {
    const member = { id: "m", name: "M", wsUrl: "ws://x", description: "d", instructions: "BRIEF" };
    expect(memberTask(member, "do it")).toBe("BRIEF\n\n## This task\ndo it");
  });

  it("sends the task alone when a member has no brief", () => {
    const member = { id: "m", name: "M", wsUrl: "ws://x", description: "d" };
    expect(memberTask(member, "do it")).toBe("do it");
  });

  it("briefs every GEO member with its category score line", () => {
    for (const member of membersOf(teamById("geo-audit") as TeamSpec)) {
      expect(member.instructions).toMatch(/score: N\/100/);
    }
  });
});

describe("systemPrompt", () => {
  it("gives the supervisor today's date, which a model cannot know", () => {
    const pair = teamById("pair") as TeamSpec;
    expect(systemPrompt(pair, [], "2026-09-20")).toContain("Today's date is 2026-09-20");
    // The default is today, not a date from the model's training data
    expect(systemPrompt(pair, [])).toContain(new Date().toISOString().slice(0, 10));
  });
});

describe("GEO member briefs", () => {
  it("keep members from writing their own reports into the user's repository", () => {
    for (const member of membersOf(teamById("geo-audit") as TeamSpec)) {
      expect(member.instructions).toContain("Do not write any files");
    }
  });
});

describe("GEO member models", () => {
  it("runs every GEO member on Sonnet at medium effort", () => {
    const members = membersOf(teamById("geo-audit") as TeamSpec);
    expect(members).toHaveLength(5);
    for (const member of members) {
      expect(member.model).toBe("sonnet");
      expect(member.effort).toBe("medium");
    }
  });

  it("leaves the coding members on their agent's own defaults", () => {
    for (const member of membersOf(teamById("full-team") as TeamSpec)) {
      expect(member.model).toBeUndefined();
      expect(member.effort).toBeUndefined();
    }
  });
});
