import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import { AGENT_CONFIGS } from "./agents.js";
import {
  adwToApply,
  currentAdwId,
  currentRosterId,
  FACTORY_AGENT_ID,
  isFactoryAgent,
  rosterToApply,
} from "./factory-selection.js";

function selectOption(id: string, currentValue: string): SessionConfigOption {
  return {
    id,
    name: id,
    category: id,
    type: "select",
    currentValue,
    options: [
      { value: "a", name: "A" },
      { value: "b", name: "B" },
    ],
  };
}

describe("isFactoryAgent", () => {
  it("recognizes the factory agent", () => {
    expect(AGENT_CONFIGS.some(isFactoryAgent)).toBe(true);
    expect(isFactoryAgent({ id: "claude" })).toBe(false);
    expect(isFactoryAgent({ id: FACTORY_AGENT_ID })).toBe(true);
  });
});

describe("adwToApply / currentAdwId", () => {
  it("asks for the picked ADW when the session is on another one", () => {
    expect(adwToApply([selectOption("adw", "scout")], "build")).toBe("build");
  });

  it("asks for nothing when the session already runs it", () => {
    expect(adwToApply([selectOption("adw", "build")], "build")).toBeUndefined();
  });

  it("asks for nothing when the agent offers no ADW option, so other agents are left alone", () => {
    expect(adwToApply([], "build")).toBeUndefined();
    expect(adwToApply(null, "build")).toBeUndefined();
    expect(adwToApply(undefined, "build")).toBeUndefined();
    expect(adwToApply([selectOption("adw", "build")], undefined)).toBeUndefined();
  });

  it("reads the ADW the session reports", () => {
    expect(currentAdwId([selectOption("adw", "build")])).toBe("build");
    expect(currentAdwId([])).toBeUndefined();
  });
});

describe("rosterToApply / currentRosterId", () => {
  it("asks for the picked roster when the session is on another one", () => {
    expect(rosterToApply([selectOption("roster", "claude-only")], "mixed")).toBe("mixed");
  });

  it("asks for nothing when the session already runs it", () => {
    expect(rosterToApply([selectOption("roster", "mixed")], "mixed")).toBeUndefined();
  });

  it("asks for nothing when the agent offers no roster option", () => {
    expect(rosterToApply([], "mixed")).toBeUndefined();
    expect(rosterToApply(null, "mixed")).toBeUndefined();
    expect(rosterToApply([selectOption("roster", "mixed")], undefined)).toBeUndefined();
  });

  it("reads the roster the session reports", () => {
    expect(currentRosterId([selectOption("roster", "mixed")])).toBe("mixed");
    expect(currentRosterId([])).toBeUndefined();
  });

  it("keeps the ADW and roster config ids independent of each other", () => {
    const options = [selectOption("adw", "scout"), selectOption("roster", "mixed")];
    expect(currentAdwId(options)).toBe("scout");
    expect(currentRosterId(options)).toBe("mixed");
    expect(adwToApply(options, "scout")).toBeUndefined();
    expect(rosterToApply(options, "claude-only")).toBe("claude-only");
  });
});
