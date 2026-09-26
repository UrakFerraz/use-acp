import { describe, expect, test } from "vitest";
import { type AgentStatus, agentStatusTone } from "./agent-status";

const idle: AgentStatus = { isLive: false, isWaiting: false, hasOpenTurn: false, hasError: false };

describe("agentStatusTone", () => {
  test("an agent that is not connected is gray", () => {
    expect(agentStatusTone(idle).label).toBe("Not connected");
  });

  test("a connected agent is green", () => {
    expect(agentStatusTone({ ...idle, isLive: true }).className).toContain("bg-emerald-500");
  });

  test("a turn in flight is orange", () => {
    expect(agentStatusTone({ ...idle, isLive: true, hasOpenTurn: true }).label).toBe("Processing");
  });

  test("an error wins over a turn in flight", () => {
    const tone = agentStatusTone({ ...idle, isLive: true, hasOpenTurn: true, hasError: true });
    expect(tone.label).toBe("Error");
  });

  test("a pending approval wins over everything", () => {
    const tone = agentStatusTone({
      isLive: true,
      isWaiting: true,
      hasOpenTurn: true,
      hasError: true,
    });
    expect(tone).toMatchObject({ label: "Waiting for approval" });
    expect(tone.className).toContain("bg-yellow-400");
  });
});
