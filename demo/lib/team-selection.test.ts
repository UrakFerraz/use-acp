import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import { AGENT_CONFIGS } from "./agents.js";
import {
  currentTeamId,
  isTeamAgent,
  singleAgents,
  TEAM_AGENT_ID,
  teamToApply,
} from "./team-selection.js";

function teamOption(currentValue: string): SessionConfigOption {
  return {
    id: "team",
    name: "Team",
    category: "team",
    type: "select",
    currentValue,
    options: [
      { value: "opencode-solo", name: "OpenCode solo" },
      { value: "pair", name: "Pair" },
    ],
  };
}

describe("singleAgents", () => {
  it("leaves the team agent and the factory agent out of the plain agent picker", () => {
    const ids = singleAgents(AGENT_CONFIGS).map((a) => a.id);
    expect(ids).not.toContain(TEAM_AGENT_ID);
    expect(ids).not.toContain("software-factory");
    expect(ids).toContain("claude");
    expect(ids).toHaveLength(AGENT_CONFIGS.length - 2);
  });

  it("recognizes the team agent", () => {
    expect(AGENT_CONFIGS.some(isTeamAgent)).toBe(true);
    expect(isTeamAgent({ id: "claude" })).toBe(false);
  });
});

describe("teamToApply", () => {
  it("asks for the picked team when the session is on another one", () => {
    expect(teamToApply([teamOption("opencode-solo")], "pair")).toBe("pair");
  });

  it("asks for nothing when the session already runs it", () => {
    expect(teamToApply([teamOption("pair")], "pair")).toBeUndefined();
  });

  it("asks for nothing when the agent offers no team, so other agents are left alone", () => {
    expect(teamToApply([], "pair")).toBeUndefined();
    expect(teamToApply(null, "pair")).toBeUndefined();
    expect(teamToApply(undefined, "pair")).toBeUndefined();
    expect(teamToApply([teamOption("pair")], undefined)).toBeUndefined();
  });

  it("reads the team the session reports", () => {
    expect(currentTeamId([teamOption("pair")])).toBe("pair");
    expect(currentTeamId([])).toBeUndefined();
  });
});
