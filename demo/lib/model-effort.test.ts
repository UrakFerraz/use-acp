import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { expect, test } from "vitest";
import {
  MODEL_EFFORT_CONFIG_ID,
  resolveModelEffortChange,
  splitModelEffort,
} from "./model-effort.js";

type SelectOptions = Extract<SessionConfigOption, { type: "select" }>["options"];

function model(currentValue: string, options: SelectOptions): SessionConfigOption {
  return {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue,
    options,
  } as SessionConfigOption;
}

const mode: SessionConfigOption = {
  id: "mode",
  name: "Session Mode",
  category: "mode",
  type: "select",
  currentValue: "default",
  options: [
    { value: "default", name: "Default" },
    { value: "yolo", name: "YOLO" },
  ],
};

// The model list Antigravity's ACP server sends
const agyModels: SelectOptions = [
  { value: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)" },
  { value: "gemini-3.8-flash-medium", name: "Gemini 3.8 Flash (Medium)" },
  { value: "gemini-3.8-flash-low", name: "Gemini 3.8 Flash (Low)" },
  { value: "gemini-3.1-pro-high", name: "Gemini 3.1 Pro (High)" },
  { value: "gemini-3.1-pro-low", name: "Gemini 3.1 Pro (Low)" },
];

test("splitModelEffort shows one model per base plus an effort option", () => {
  const [split, effort, rest] = splitModelEffort([
    model("gemini-3.8-flash-medium", agyModels),
    mode,
  ]);
  expect(split).toMatchObject({
    id: "model",
    currentValue: "gemini-3.8-flash",
    options: [
      { value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
      { value: "gemini-3.1-pro", name: "Gemini 3.1 Pro" },
    ],
  });
  expect(effort).toEqual({
    id: MODEL_EFFORT_CONFIG_ID,
    name: "Effort",
    category: "thought_level",
    type: "select",
    currentValue: "medium",
    options: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
    ],
  });
  expect(rest).toBe(mode);
});

test("splitModelEffort offers only the levels of the current model", () => {
  const [, effort] = splitModelEffort([model("gemini-3.1-pro-high", agyModels)]);
  expect(effort).toMatchObject({
    currentValue: "high",
    options: [
      { value: "low", name: "Low" },
      { value: "high", name: "High" },
    ],
  });
});

test("splitModelEffort keeps grouped models grouped", () => {
  const [split] = splitModelEffort([
    model("gemini-3.1-pro-low", [{ group: "google", name: "Google", options: agyModels }]),
  ]);
  expect(split).toMatchObject({
    options: [
      {
        group: "google",
        options: [{ value: "gemini-3.8-flash" }, { value: "gemini-3.1-pro" }],
      },
    ],
  });
});

test("splitModelEffort leaves agents with their own effort option or no levels alone", () => {
  const effort: SessionConfigOption = {
    id: "effort",
    name: "Effort",
    category: "thought_level",
    type: "select",
    currentValue: "default",
    options: [{ value: "default", name: "Default" }],
  };
  const withEffort = [model("gemini-3.8-flash-high", agyModels), effort];
  expect(splitModelEffort(withEffort)).toBe(withEffort);

  const plain = [model("sonnet", [{ value: "sonnet", name: "Sonnet" }])];
  expect(splitModelEffort(plain)).toBe(plain);
});

test("resolveModelEffortChange turns an effort change into a model id", () => {
  const options = [model("gemini-3.8-flash-medium", agyModels)];
  expect(resolveModelEffortChange(options, MODEL_EFFORT_CONFIG_ID, "low")).toEqual({
    configId: "model",
    value: "gemini-3.8-flash-low",
  });
});

test("resolveModelEffortChange keeps the level, or the nearest one, across models", () => {
  const onHigh = [model("gemini-3.8-flash-high", agyModels)];
  expect(resolveModelEffortChange(onHigh, "model", "gemini-3.1-pro")).toEqual({
    configId: "model",
    value: "gemini-3.1-pro-high",
  });

  // Pro has no medium: low and high are as close, so the higher one wins
  const onMedium = [model("gemini-3.8-flash-medium", agyModels)];
  expect(resolveModelEffortChange(onMedium, "model", "gemini-3.1-pro")).toEqual({
    configId: "model",
    value: "gemini-3.1-pro-high",
  });

  const onProLow = [model("gemini-3.1-pro-low", agyModels)];
  expect(resolveModelEffortChange(onProLow, "model", "gemini-3.8-flash")).toEqual({
    configId: "model",
    value: "gemini-3.8-flash-low",
  });
});

test("resolveModelEffortChange passes other options and level-less models through", () => {
  const options = [model("gemini-3.8-flash-high", [...agyModels, { value: "custom", name: "X" }])];
  expect(resolveModelEffortChange(options, "model", "custom")).toEqual({
    configId: "model",
    value: "custom",
  });
  expect(resolveModelEffortChange(options, "mode", "yolo")).toEqual({
    configId: "mode",
    value: "yolo",
  });
});
