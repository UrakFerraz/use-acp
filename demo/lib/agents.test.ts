import { describe, expect, it } from "vitest";
import { AGENT_CONFIGS } from "./agents.ts";

describe("AGENT_CONFIGS", () => {
  it("offers Claude, Codex and Antigravity, and no OpenCode", () => {
    const ids = AGENT_CONFIGS.map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining(["claude", "codex", "agy"]));
    expect(ids).not.toContain("opencode");
  });

  it("gives every agent its own hub port", () => {
    const ports = AGENT_CONFIGS.map((a) => new URL(a.wsUrl).port);
    expect(new Set(ports).size).toBe(ports.length);
  });
});
