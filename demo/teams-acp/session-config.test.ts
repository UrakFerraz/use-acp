import type { SessionConfigOption, SessionConfigSelectOption } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import {
  currentValues,
  effortChange,
  findConfigOption,
  matchConfigValue,
  modelChange,
  unmetPreferences,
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

describe("effortChange above high", () => {
  const withXhigh = (): SessionConfigOption => {
    const option = effortOption() as Extract<SessionConfigOption, { type: "select" }>;
    const flat = option.options as SessionConfigSelectOption[];
    return { ...option, options: [...flat, { value: "xhigh", name: "Extra high" }] };
  };

  it("asks for xhigh when the model offers it", () => {
    expect(effortChange([withXhigh()], "xhigh")).toEqual({ configId: "effort", value: "xhigh" });
  });

  it("steps down max -> xhigh -> high to the first level the model offers", () => {
    expect(effortChange([withXhigh()], "max")).toEqual({ configId: "effort", value: "xhigh" });
    expect(effortChange([effortOption()], "xhigh")).toEqual({ configId: "effort", value: "high" });
    expect(effortChange([effortOption()], "max")).toEqual({ configId: "effort", value: "high" });
  });

  it("never steps down below high", () => {
    const option = effortOption() as Extract<SessionConfigOption, { type: "select" }>;
    const lowOnly = { ...option, options: [{ value: "low", name: "Low" }] };
    expect(effortChange([lowOnly], "xhigh")).toBeUndefined();
    expect(effortChange([lowOnly], "medium")).toBeUndefined();
  });
});

describe("modelChange for agents whose model ids carry the effort (agy)", () => {
  const agyModels = (currentValue = "gemini-3.1-pro-low"): SessionConfigOption => ({
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue,
    options: [
      { value: "gemini-3.1-pro-low", name: "Gemini 3.1 Pro (Low)" },
      { value: "gemini-3.1-pro-high", name: "Gemini 3.1 Pro (High)" },
      { value: "neon-1-low", name: "Neon 1 (Low)" },
      { value: "neon-1-medium", name: "Neon 1 (Medium)" },
      { value: "neon-1-high", name: "Neon 1 (High)" },
    ],
  });

  it("picks the wanted effort's sibling of the model that matched", () => {
    expect(modelChange([agyModels()], "neon", "high")).toEqual({
      configId: "model",
      value: "neon-1-high",
    });
    expect(modelChange([agyModels()], "neon", "medium")?.value).toBe("neon-1-medium");
  });

  it("takes a display name exactly, so a roster can name one effort's model", () => {
    expect(modelChange([agyModels()], "Neon 1 (High)", "high")?.value).toBe("neon-1-high");
  });

  it("steps down to the highest level the model has", () => {
    expect(modelChange([agyModels()], "neon", "xhigh")?.value).toBe("neon-1-high");
    expect(modelChange([agyModels()], "neon", "max")?.value).toBe("neon-1-high");
  });

  it("picks xhigh where the model offers it, and keeps the exact xhigh name", () => {
    const withXhigh = agyModels();
    if (withXhigh.type === "select") {
      withXhigh.options = [
        ...withXhigh.options,
        { value: "neon-1-xhigh", name: "Neon 1 (XHigh)" },
      ] as typeof withXhigh.options;
    }
    expect(modelChange([withXhigh], "neon", "xhigh")?.value).toBe("neon-1-xhigh");
    expect(modelChange([withXhigh], "neon", "max")?.value).toBe("neon-1-xhigh");
    expect(modelChange([withXhigh], "Neon 1 (XHigh)", "xhigh")?.value).toBe("neon-1-xhigh");
    expect(modelChange([withXhigh], "Neon 1 (High)", "high")?.value).toBe("neon-1-high");
  });

  it("keeps the matched id when there is no sibling, or no effort was asked for", () => {
    expect(modelChange([agyModels("x")], "gemini-3.1-pro", "medium")?.value).toBe(
      "gemini-3.1-pro-low",
    );
    expect(modelChange([agyModels("x")], "neon")?.value).toBe("neon-1-low");
  });

  it("leaves model choice alone when the agent has a real effort option", () => {
    expect(modelChange([agyModels("x"), effortOption()], "neon", "high")?.value).toBe("neon-1-low");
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

describe("unmetPreferences", () => {
  const agy = (currentValue: string): SessionConfigOption => ({
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue,
    options: [
      { value: "gemini-4-neon-medium", name: "Gemini 4 Neon (Medium)" },
      { value: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
    ],
  });

  it("says nothing when a display name is met by its id and the effort lives in the id", () => {
    expect(unmetPreferences([agy("gemini-4-neon-high")], "Gemini 4 Neon (High)", "high")).toEqual(
      [],
    );
  });

  it("says nothing when the model and the effort option are on what was asked", () => {
    const options = [modelOption("claude-opus-4-1"), effortOption("high")];
    expect(unmetPreferences(options, "opus", "high")).toEqual([]);
    // max steps down to the highest level offered: high here
    expect(unmetPreferences(options, "opus", "max")).toEqual([]);
  });

  it("names a model or effort the agent doesn't offer", () => {
    const options = [modelOption("default"), effortOption("default")];
    expect(unmetPreferences(options, "gpt-9", "turbo")).toEqual([
      `wanted model "gpt-9", which the agent doesn't offer; on "default"`,
      `wanted effort "turbo", which the agent doesn't offer; on "default"`,
    ]);
  });

  it("names a model the agent stayed off", () => {
    expect(unmetPreferences([agy("gemini-4-neon-medium")], "Gemini 4 Neon (High)", "high")).toEqual(
      ['wanted model "Gemini 4 Neon (High)", agent stayed on "gemini-4-neon-medium"'],
    );
  });

  it("names an effort an agent without an effort setting can't take", () => {
    expect(unmetPreferences([modelOption("claude-opus-4-1")], undefined, "high")).toEqual([
      'wanted effort "high", but the agent offers no effort setting',
    ]);
  });
});
