import { describe, expect, it } from "vitest";
import { AGENT_CONFIGS } from "../lib/agents.ts";
import {
  DEFAULT_PROTECTED_FILES,
  ROSTERS,
  resolveRoster,
  rosterById,
  validateRoster,
} from "./roster.ts";

const claudeWsUrl = AGENT_CONFIGS.find((a) => a.id === "claude")?.wsUrl;

describe("ROSTERS", () => {
  it("has claude-only and mixed", () => {
    expect(ROSTERS.map((r) => r.id).sort()).toEqual(["claude-only", "mixed"]);
  });

  it("claude-only puts every role on the claude wsUrl", () => {
    const roster = rosterById("claude-only");
    for (const spec of Object.values(roster?.roles ?? {})) {
      expect(spec.agentId).toBe("claude");
      expect(spec.wsUrl).toBe(claudeWsUrl);
    }
  });

  it("mixed spreads roles across agents", () => {
    const roster = rosterById("mixed");
    expect(roster?.roles.builder.agentId).toBe("codex");
    expect(roster?.roles.scout.agentId).toBe("agy");
    expect(roster?.roles.documenter.agentId).toBe("opencode");
    expect(roster?.roles.planner.agentId).toBe("claude");
    expect(roster?.roles.reviewer.agentId).toBe("claude");
  });

  it("applies the default writes policy per role", () => {
    const roster = rosterById("claude-only");
    expect(roster?.roles.planner.writes).toEqual(["specs/"]);
    expect(roster?.roles.builder.writes).toBeNull();
    expect(roster?.roles.scout.writes).toEqual([]);
    expect(roster?.roles.reviewer.writes).toEqual([]);
    expect(roster?.roles.documenter.writes).toEqual(["app_docs/", "docs/", "**/*.md", "*.md"]);
  });

  it("protects the factory's own code and env files by default", () => {
    expect(rosterById("claude-only")?.protectedFiles).toEqual(DEFAULT_PROTECTED_FILES);
  });
});

describe("resolveRoster", () => {
  it("throws for an unknown roster id", () => {
    expect(() => resolveRoster("nope", {})).toThrow(/unknown roster/);
  });

  it("leaves a roster untouched with no env overrides", () => {
    const resolved = resolveRoster("claude-only", {});
    expect(resolved).toEqual(rosterById("claude-only"));
  });

  it("overrides a role's agent, re-deriving its wsUrl", () => {
    const codexWsUrl = AGENT_CONFIGS.find((a) => a.id === "codex")?.wsUrl;
    const resolved = resolveRoster("claude-only", { FACTORY_BUILDER_AGENT: "codex" });
    expect(resolved.roles.builder.agentId).toBe("codex");
    expect(resolved.roles.builder.wsUrl).toBe(codexWsUrl);
    // Untouched roles keep their original wsUrl
    expect(resolved.roles.planner.wsUrl).toBe(claudeWsUrl);
  });

  it("overrides model and effort independently of agent", () => {
    const resolved = resolveRoster("claude-only", {
      FACTORY_PLANNER_MODEL: "opus",
      FACTORY_PLANNER_EFFORT: "high",
    });
    expect(resolved.roles.planner.model).toBe("opus");
    expect(resolved.roles.planner.effort).toBe("high");
    expect(resolved.roles.planner.agentId).toBe("claude");
  });
});

describe("validateRoster", () => {
  it("passes for a roster whose required roles all have prompts on disk", () => {
    const roster = resolveRoster("claude-only", {});
    expect(validateRoster(roster, ["planner", "builder"])).toEqual([]);
  });

  it("flags a missing role", () => {
    const roster = resolveRoster("claude-only", {});
    delete (roster.roles as Partial<typeof roster.roles>).builder;
    const problems = validateRoster(roster, ["builder"]);
    expect(problems.some((p) => p.includes('no "builder" role'))).toBe(true);
  });

  it("flags an unknown agentId", () => {
    const roster = resolveRoster("claude-only", {});
    // @ts-expect-error - deliberately invalid for the test
    roster.roles.builder.agentId = "not-a-real-agent";
    const problems = validateRoster(roster, ["builder"]);
    expect(problems.some((p) => p.includes("unknown agentId"))).toBe(true);
  });

  it("flags a missing prompt file", () => {
    const roster = resolveRoster("claude-only", {});
    roster.roles.builder.prompts.system = "/nowhere/system.md";
    const problems = validateRoster(roster, ["builder"]);
    expect(problems.some((p) => p.includes("missing its system prompt"))).toBe(true);
  });
});
