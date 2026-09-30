import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import { AGENT_CONFIGS } from "./agents.js";
import {
  adwToApply,
  configToApply,
  currentAdwId,
  currentConfigId,
  FACTORY_AGENT_ID,
  isFactoryAgent,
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

describe("configToApply / currentConfigId", () => {
  it("asks for the picked config when the session is on another one", () => {
    expect(configToApply([selectOption("config", "claude")], "frontier")).toBe("frontier");
  });

  it("asks for nothing when the session already runs it", () => {
    expect(configToApply([selectOption("config", "frontier")], "frontier")).toBeUndefined();
  });

  it("asks for nothing when the agent offers no config option", () => {
    expect(configToApply([], "frontier")).toBeUndefined();
    expect(configToApply(null, "frontier")).toBeUndefined();
    expect(configToApply([selectOption("config", "frontier")], undefined)).toBeUndefined();
  });

  it("reads the config the session reports", () => {
    expect(currentConfigId([selectOption("config", "frontier")])).toBe("frontier");
    expect(currentConfigId([])).toBeUndefined();
  });

  it("keeps the ADW and config config ids independent of each other", () => {
    const options = [selectOption("adw", "scout"), selectOption("config", "frontier")];
    expect(currentAdwId(options)).toBe("scout");
    expect(currentConfigId(options)).toBe("frontier");
    expect(adwToApply(options, "scout")).toBeUndefined();
    expect(configToApply(options, "claude")).toBe("claude");
  });
});
