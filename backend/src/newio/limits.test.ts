import { describe, expect, test } from "vitest";
import { agentLimit } from "./limits.ts";

describe("agentLimit", () => {
  test("defaults to 20 agents per human", () => {
    expect(agentLimit({})).toBe(20);
  });

  test("NEWIO_MAX_AGENTS sets it", () => {
    expect(agentLimit({ NEWIO_MAX_AGENTS: "5" })).toBe(5);
    expect(agentLimit({ NEWIO_MAX_AGENTS: " 50 " })).toBe(50);
  });

  test("a value that isn't a positive whole number is ignored", () => {
    for (const value of ["", "0", "-3", "2.5", "many"]) {
      expect(agentLimit({ NEWIO_MAX_AGENTS: value })).toBe(20);
    }
  });
});
