import { describe, expect, it } from "vitest";
import { gatewayFromOpencode, parseJsonc } from "./config.ts";
import {
  MEMBERS,
  membersOf,
  notePath,
  systemPrompt,
  TEAMS,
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
