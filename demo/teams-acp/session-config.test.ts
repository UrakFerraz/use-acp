import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import {
  currentValues,
  effortChange,
  findConfigOption,
  matchConfigValue,
  modelChange,
} from "./session-config.ts";

// Shaped like what @agentclientprotocol/claude-agent-acp sends
function modelOption(currentValue = "default"): SessionConfigOption {
  return {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue,
    options: [
      { value: "default", name: "Default" },
      { value: "claude-sonnet-4-5", name: "Sonnet 4.5" },
      { value: "claude-opus-4-1", name: "Opus 4.1" },
    ],
  };
}

function effortOption(currentValue = "default"): SessionConfigOption {
  return {
    id: "effort",
    name: "Effort",
    category: "thought_level",
    type: "select",
    currentValue,
    options: [
      { value: "default", name: "Default" },
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
    ],
  };
}

describe("matchConfigValue", () => {
  it("matches an exact id or display name first", () => {
    expect(matchConfigValue(modelOption() as never, "claude-opus-4-1")).toBe("claude-opus-4-1");
    expect(matchConfigValue(modelOption() as never, "Sonnet 4.5")).toBe("claude-sonnet-4-5");
  });

  it('falls back to a contained match, so "sonnet" finds the versioned id', () => {
    expect(matchConfigValue(modelOption() as never, "sonnet")).toBe("claude-sonnet-4-5");
    expect(matchConfigValue(modelOption() as never, "SONNET")).toBe("claude-sonnet-4-5");
  });

  it("prefers an exact value over a longer one that contains it", () => {
    const option = {
      ...(modelOption() as { options: unknown }),
      options: [
        { value: "sonnet-legacy", name: "Old" },
        { value: "sonnet", name: "Sonnet" },
      ],
    };
    expect(matchConfigValue(option as never, "sonnet")).toBe("sonnet");
  });

  it("matches nothing when the agent doesn't offer it, leaving the default alone", () => {
    expect(matchConfigValue(modelOption() as never, "gemini")).toBeUndefined();
    expect(matchConfigValue(undefined, "sonnet")).toBeUndefined();
    expect(matchConfigValue(modelOption() as never, "  ")).toBeUndefined();
  });
});

describe("modelChange and effortChange", () => {
  it("asks for the model, then the effort the agent offers for it", () => {
    expect(modelChange([modelOption()], "sonnet")).toEqual({
      configId: "model",
      value: "claude-sonnet-4-5",
    });
    expect(effortChange([modelOption(), effortOption()], "medium")).toEqual({
      configId: "effort",
      value: "medium",
    });
  });

  it("sends nothing when the session already runs it", () => {
    expect(modelChange([modelOption("claude-sonnet-4-5")], "sonnet")).toBeUndefined();
    expect(effortChange([effortOption("medium")], "medium")).toBeUndefined();
  });

  it("sends nothing when the option is missing, which is how effort arrives before a model is set", () => {
    expect(effortChange([modelOption()], "medium")).toBeUndefined();
    expect(modelChange([], "sonnet")).toBeUndefined();
    expect(modelChange(null, "sonnet")).toBeUndefined();
    expect(modelChange([modelOption()], undefined)).toBeUndefined();
  });

  it("finds an option by category when its id differs", () => {
    const renamed = { ...(effortOption() as object), id: "thinking" } as SessionConfigOption;
    expect(findConfigOption([renamed], "effort", "thought_level")?.id).toBe("thinking");
    expect(effortChange([renamed], "high")).toEqual({ configId: "thinking", value: "high" });
  });
});

describe("currentValues", () => {
  it("reports what the member ended up on", () => {
    expect(currentValues([modelOption("claude-sonnet-4-5"), effortOption("medium")])).toEqual({
      model: "claude-sonnet-4-5",
      effort: "medium",
    });
    expect(currentValues([])).toEqual({ model: undefined, effort: undefined });
  });
});
