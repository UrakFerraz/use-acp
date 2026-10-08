import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { describe, expect, test } from "vitest";
import {
  choiceChange,
  effortOption,
  modelOption,
  modeValue,
  reportedOptions,
  wantedChoices,
} from "./choices.ts";

const select = (
  id: string,
  category: string,
  current: string,
  values: Array<[string, string]>,
): SessionConfigOption => ({
  type: "select",
  id,
  name: id,
  category,
  currentValue: current,
  options: values.map(([value, name]) => ({ value, name })),
});

const MODELS: Array<[string, string]> = [
  ["claude-opus-5", "Opus 5"],
  ["claude-sonnet-5", "Sonnet 5"],
];
const options = (model: string, effort?: string): SessionConfigOption[] => [
  select("model", "model", model, MODELS),
  ...(effort
    ? [
        select("reasoning_effort", "thought_level", effort, [
          ["low", "Low"],
          ["high", "High"],
        ]),
      ]
    : []),
];

describe("wantedChoices", () => {
  test("a conversation's pick outranks the agent's model; effort is the agent's", () => {
    expect(wantedChoices({ model: "opus", effort: "high" }, "sonnet")).toEqual({
      model: "sonnet",
      effort: "high",
      mode: null,
    });
    expect(wantedChoices({ model: "opus", effort: null }, null)).toMatchObject({
      model: "opus",
      effort: null,
    });
  });

  test("a conversation's picked mode outranks the agent's permission mode", () => {
    expect(wantedChoices({ permission_mode: "plan" }, null).mode).toBe("plan");
    expect(wantedChoices({ permission_mode: "plan" }, null, "auto").mode).toBe("auto");
  });

  test("nothing set wants nothing", () => {
    expect(wantedChoices({}, null)).toEqual({ model: null, effort: null, mode: null });
    expect(wantedChoices(null, null)).toEqual({ model: null, effort: null, mode: null });
  });
});

describe("choiceChange", () => {
  test("nothing wanted, or nothing offered, changes nothing", () => {
    expect(choiceChange(modelOption(options("claude-opus-5")), null, null)).toEqual({});
    expect(choiceChange(effortOption(options("claude-opus-5")), "high", null)).toEqual({});
  });

  test("a name the program knows becomes the value it uses", () => {
    expect(choiceChange(modelOption(options("claude-opus-5")), "sonnet", null)).toEqual({
      change: { configId: "model", value: "claude-sonnet-5" },
    });
  });

  test("already there changes nothing", () => {
    expect(choiceChange(modelOption(options("claude-opus-5")), "opus", null)).toEqual({});
  });

  test("the effort option is found by its category, whatever the program calls it", () => {
    expect(choiceChange(effortOption(options("claude-opus-5", "low")), "high", null)).toEqual({
      change: { configId: "reasoning_effort", value: "high" },
    });
  });

  test("a value the program has nothing like is missing", () => {
    expect(choiceChange(modelOption(options("claude-opus-5")), "gpt", null)).toEqual({
      missing: true,
    });
  });

  test("a change the program answered with another name is not asked again", () => {
    // Asked for sonnet; the program now reports an id that is not in its own list
    const moved = modelOption(options("sonnet-latest"));
    const settled = { want: "sonnet", got: "sonnet-latest" };
    expect(choiceChange(moved, "sonnet", settled)).toEqual({});
    // Until the session is somewhere else again, or something else is wanted
    expect(choiceChange(modelOption(options("claude-opus-5")), "sonnet", settled)).toEqual({
      change: { configId: "model", value: "claude-sonnet-5" },
    });
    expect(choiceChange(moved, "opus", settled)).toEqual({
      change: { configId: "model", value: "claude-opus-5" },
    });
  });
});

describe("modeValue", () => {
  const modes = [
    { value: "default", name: "Manual" },
    { value: "acceptEdits", name: "Accept edits" },
  ];

  test("finds a mode by its id, whatever the case, or by its name", () => {
    expect(modeValue(modes, "acceptEdits")).toBe("acceptEdits");
    expect(modeValue(modes, "acceptedits")).toBe("acceptEdits");
    expect(modeValue(modes, "manual")).toBe("default");
  });

  test("finds nothing the program doesn't offer", () => {
    expect(modeValue(modes, "plan")).toBeUndefined();
    expect(modeValue([], "default")).toBeUndefined();
  });
});

describe("reportedOptions", () => {
  test("carries the session's permission modes, and keeps them when a session shows none", () => {
    const modes = [{ value: "plan", name: "Plan" }];
    const first = reportedOptions(null, options("claude-opus-5"), [], modes);
    expect(first?.modes).toEqual(modes);
    expect(reportedOptions(first, options("claude-sonnet-5"))?.modes).toEqual(modes);
    // A program with modes and no model option still has them listed
    expect(reportedOptions(null, [], [], modes)).toEqual({ models: [], efforts: {}, modes });
  });

  const low = { value: "low", name: "Low" };
  const high = { value: "high", name: "High" };

  test("lists the models, and the effort levels of the model in use", () => {
    expect(reportedOptions(null, options("claude-opus-5", "low"))).toEqual({
      models: [
        { value: "claude-opus-5", name: "Opus 5" },
        { value: "claude-sonnet-5", name: "Sonnet 5" },
      ],
      efforts: { "claude-opus-5": [low, high] },
    });
  });

  test("keeps the levels other models showed before", () => {
    const first = reportedOptions(null, options("claude-opus-5", "low"));
    const second = reportedOptions(first, options("claude-sonnet-5"));
    expect(second?.efforts).toEqual({ "claude-opus-5": [low, high], "claude-sonnet-5": [] });
  });

  test("a catalogue too long to pick from is not listed", () => {
    const many = Array.from({ length: 301 }, (_, i): [string, string] => [`m${i}`, `M${i}`]);
    expect(reportedOptions(null, [select("model", "model", "m0", many)])).toEqual({
      models: [],
      efforts: {},
    });
  });

  test("a shortlist keeps only its models, in its order, however many the program offers", () => {
    const many = Array.from({ length: 400 }, (_, i): [string, string] => [`m${i}`, `M${i}`]);
    const offered = [select("model", "model", "m7", many)];
    expect(reportedOptions(null, offered, ["m300", "m7", "not-offered"])).toEqual({
      models: [
        { value: "m300", name: "M300" },
        { value: "m7", name: "M7" },
      ],
      efforts: { m7: [] },
    });
  });

  test("a shortlist the program offers none of leaves its own list, and its cap", () => {
    expect(reportedOptions(null, options("claude-opus-5"), ["elsewhere/model"])?.models).toEqual([
      { value: "claude-opus-5", name: "Opus 5" },
      { value: "claude-sonnet-5", name: "Sonnet 5" },
    ]);
    const many = Array.from({ length: 301 }, (_, i): [string, string] => [`m${i}`, `M${i}`]);
    expect(reportedOptions(null, [select("model", "model", "m0", many)], ["x"])?.models).toEqual(
      [],
    );
  });

  test("a program with no model option reports nothing new", () => {
    const before = reportedOptions(null, options("claude-opus-5"));
    expect(reportedOptions(before, [])).toBe(before);
    expect(reportedOptions(null, [])).toBeNull();
  });
});
