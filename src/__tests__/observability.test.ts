import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { describe, expect, test } from "vitest";
import { contextKey, currentEffort, currentModel, isModelOption } from "../observability.js";

function select(id: string, currentValue: string, category?: string): SessionConfigOption {
  return {
    type: "select",
    id,
    name: id,
    category,
    currentValue,
    options: [{ value: currentValue, name: currentValue }],
  } as SessionConfigOption;
}

describe("currentModel", () => {
  test("reads the option categorised as the model", () => {
    expect(
      currentModel([select("effort", "high", "thought_level"), select("m", "gpt-x", "model")]),
    ).toBe("gpt-x");
  });

  test("falls back to an uncategorised option called `model`", () => {
    expect(currentModel([select("model", "claude-sonnet")])).toBe("claude-sonnet");
  });

  test("does not mistake another category's option for the model", () => {
    expect(currentModel([select("model", "x", "mode")])).toBeNull();
  });

  test("is null when there is nothing to read", () => {
    expect(currentModel(undefined)).toBeNull();
    expect(currentModel(null)).toBeNull();
    expect(currentModel([])).toBeNull();
    expect(currentModel([select("effort", "high", "thought_level")])).toBeNull();
  });

  test("ignores a boolean option that claims the model category", () => {
    const boolean = {
      type: "boolean",
      id: "model",
      name: "m",
      category: "model",
      currentValue: true,
    };
    expect(currentModel([boolean as SessionConfigOption])).toBeNull();
  });
});

describe("currentEffort", () => {
  test("reads the option categorised as the thought level, next to a model option", () => {
    expect(
      currentEffort([select("m", "gpt-x", "model"), select("effort", "high", "thought_level")]),
    ).toBe("high");
  });

  test("is null without a thought_level option", () => {
    expect(currentEffort([select("m", "gpt-x", "model")])).toBeNull();
    expect(currentEffort([select("effort", "high")])).toBeNull();
    expect(currentEffort([])).toBeNull();
    expect(currentEffort(null)).toBeNull();
    expect(currentEffort(undefined)).toBeNull();
  });

  test("ignores a non-select option that claims the thought_level category", () => {
    const boolean = {
      type: "boolean",
      id: "think",
      name: "Think",
      category: "thought_level",
      currentValue: true,
    };
    expect(currentEffort([boolean as SessionConfigOption])).toBeNull();
  });
});

describe("isModelOption", () => {
  test("matches by category, or by the conventional id when there is no category", () => {
    expect(isModelOption(select("anything", "x", "model"))).toBe(true);
    expect(isModelOption(select("model", "x"))).toBe(true);
    expect(isModelOption(select("model", "x", "mode"))).toBe(false);
    expect(isModelOption(select("effort", "x"))).toBe(false);
  });
});

describe("contextKey", () => {
  test("is equal for the same numbers and differs when any of them changes", () => {
    const base = { used: 10, size: 100 };
    expect(contextKey(base)).toBe(contextKey({ ...base }));
    expect(contextKey(base)).not.toBe(contextKey({ ...base, used: 11 }));
    expect(contextKey(base)).not.toBe(contextKey({ ...base, size: 200 }));
    expect(contextKey(base)).not.toBe(
      contextKey({ ...base, cost: { amount: 1, currency: "USD" } }),
    );
    expect(contextKey({ ...base, cost: { amount: 1, currency: "USD" } })).not.toBe(
      contextKey({ ...base, cost: { amount: 1, currency: "EUR" } }),
    );
  });
});
