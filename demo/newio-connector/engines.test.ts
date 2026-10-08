import { describe, expect, test } from "vitest";
import { sessionMeta, spawnEnv } from "./engines.ts";

const BASE = { PATH: "/usr/bin", HOME: "/home/me" };

describe("sessionMeta", () => {
  test("is nothing while the agent decides by itself, whatever else is saved", () => {
    expect(sessionMeta({ type: "claude-code" })).toBeUndefined();
    expect(
      sessionMeta({ type: "claude-code", subagents: "agent", team_model: "haiku" }),
    ).toBeUndefined();
  });

  test("off takes the sub-agent tool away from a Claude Code session", () => {
    expect(sessionMeta({ type: "claude-code", subagents: "off" })).toEqual({
      claudeCode: { options: { disallowedTools: ["Agent"] } },
    });
  });

  test("team turns Claude Code's teams on: on the session's own model, or the team's when given", () => {
    expect(sessionMeta({ type: "claude-code", subagents: "team" })).toEqual({
      claudeCode: {
        options: {
          env: {
            CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1",
            CLAUDE_CODE_SUBAGENT_MODEL: "inherit",
            CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1",
          },
        },
      },
    });
    expect(sessionMeta({ type: "claude-code", subagents: "team", team_model: "haiku" })).toEqual({
      claudeCode: {
        options: {
          env: {
            CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1",
            CLAUDE_CODE_SUBAGENT_MODEL: "haiku",
            CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1",
          },
        },
      },
    });
  });

  test("is nothing for programs that take their policy at launch, or not at all", () => {
    expect(sessionMeta({ type: "codex", subagents: "off" })).toBeUndefined();
    expect(sessionMeta({ type: "agy", subagents: "off" })).toBeUndefined();
  });
});

describe("spawnEnv", () => {
  test("adds nothing while the agent decides, or for a session-level program", () => {
    expect(spawnEnv({ type: "codex" }, BASE)).toEqual({ env: BASE, skipped: [] });
    expect(spawnEnv({ type: "codex", subagents: "agent", team_model: "x" }, BASE).env).toEqual(
      BASE,
    );
    expect(spawnEnv({ type: "claude-code", subagents: "off" }, BASE).env).toEqual(BASE);
  });

  test("keeps the environment it was given, whether the owner's or the connector's", () => {
    const { env } = spawnEnv({ type: "codex", subagents: "off" }, BASE);
    expect(env).toMatchObject(BASE);
    expect(Object.keys(env).sort()).toEqual(["CODEX_CONFIG", "HOME", "PATH"]);
    // An empty one stays empty of everything else: the caller chose it
    expect(Object.keys(spawnEnv({ type: "codex", subagents: "off" }, {}).env)).toEqual([
      "CODEX_CONFIG",
    ]);
  });

  test("codex: off switches its sub-agents off; a team gets its model and effort", () => {
    const off = spawnEnv({ type: "codex", subagents: "off" }, BASE).env as Record<string, string>;
    expect(JSON.parse(off.CODEX_CONFIG ?? "")).toEqual({
      features: { multi_agent: false, multi_agent_v2: false },
    });
    const team = spawnEnv(
      { type: "codex", subagents: "team", team_model: "gpt-5.5", team_effort: "low" },
      BASE,
    ).env as Record<string, string>;
    expect(JSON.parse(team.CODEX_CONFIG ?? "")).toEqual({
      agents: { default_subagent_model: "gpt-5.5", default_subagent_reasoning_effort: "low" },
    });
    expect(spawnEnv({ type: "codex", subagents: "team" }, BASE).env).toEqual(BASE);
  });

  test("opencode: off denies the task tool; a team's model goes on its built-in sub-agents", () => {
    const off = spawnEnv({ type: "opencode", subagents: "off" }, BASE).env as Record<
      string,
      string
    >;
    expect(JSON.parse(off.OPENCODE_PERMISSION ?? "")).toEqual({ task: "deny" });
    const team = spawnEnv(
      { type: "opencode", subagents: "team", team_model: "anthropic/haiku", team_effort: "low" },
      BASE,
    ).env as Record<string, string>;
    const member = { model: "anthropic/haiku", variant: "low" };
    expect(JSON.parse(team.OPENCODE_CONFIG_CONTENT ?? "")).toEqual({
      agent: { general: member, explore: member },
    });
    // An effort alone has no model to apply to
    expect(spawnEnv({ type: "opencode", subagents: "team", team_effort: "low" }, BASE).env).toEqual(
      BASE,
    );
  });

  test("merges into a config the owner already set, keeping the rest of it", () => {
    const base = { ...BASE, CODEX_CONFIG: '{"model":"gpt-5.5","features":{"web_search":true}}' };
    const { env, skipped } = spawnEnv({ type: "codex", subagents: "off" }, base);
    expect(skipped).toEqual([]);
    expect(JSON.parse(env.CODEX_CONFIG)).toEqual({
      model: "gpt-5.5",
      features: { web_search: true, multi_agent: false, multi_agent_v2: false },
    });
  });

  test("leaves a variable that isn't a JSON object alone, and says so", () => {
    for (const value of ["not json", "[1]", '"text"']) {
      const base = { ...BASE, CODEX_CONFIG: value };
      expect(spawnEnv({ type: "codex", subagents: "off" }, base)).toEqual({
        env: base,
        skipped: ["CODEX_CONFIG"],
      });
    }
  });

  test("a policy the program can't follow adds nothing", () => {
    expect(spawnEnv({ type: "agy", subagents: "off" }, BASE).env).toEqual(BASE);
  });
});
