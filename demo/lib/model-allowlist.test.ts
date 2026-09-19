import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { expect, test } from "vitest";
import { disallowedCurrentModel, isAllowedModel, restrictModelOptions } from "./model-allowlist.js";

const allowed = ["omniroute/omini-unlimited", "9router/9router-unlimited"];

const effort: SessionConfigOption = {
  id: "effort",
  name: "Effort",
  category: "thought_level",
  type: "select",
  currentValue: "default",
  options: [{ value: "default", name: "Default" }],
};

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

test("isAllowedModel accepts exact ids and their variants only", () => {
  expect(isAllowedModel("omniroute/omini-unlimited", allowed)).toBe(true);
  expect(isAllowedModel("omniroute/omini-unlimited/high", allowed)).toBe(true);
  expect(isAllowedModel("omniroute/omini-unlimited-2", allowed)).toBe(false);
  expect(isAllowedModel("openai/gpt-5", allowed)).toBe(false);
  expect(isAllowedModel("openai/gpt-5", undefined)).toBe(true);
});

test("restrictModelOptions filters a flat model list and keeps other options", () => {
  const options = [
    model("omniroute/omini-unlimited", [
      { value: "omniroute/omini-unlimited", name: "OmniRoute/omini-unlimited" },
      { value: "omniroute/gpt-5", name: "OmniRoute/gpt-5" },
      { value: "9router/9router-unlimited", name: "9router/9router-unlimited" },
    ]),
    effort,
  ];

  const [restricted, untouched] = restrictModelOptions(options, allowed);

  expect(
    restricted?.type === "select" && restricted.options.map((o) => ("value" in o ? o.value : "")),
  ).toEqual(["omniroute/omini-unlimited", "9router/9router-unlimited"]);
  expect(untouched).toBe(effort);
});

test("restrictModelOptions drops groups left without allowed models", () => {
  const [restricted] = restrictModelOptions(
    [
      model("9router/9router-unlimited", [
        { group: "a", name: "A", options: [{ value: "openai/gpt-5", name: "gpt-5" }] },
        { group: "b", name: "B", options: [{ value: "9router/9router-unlimited", name: "9r" }] },
      ]),
    ],
    allowed,
  );

  expect(restricted?.type === "select" && restricted.options).toEqual([
    { group: "b", name: "B", options: [{ value: "9router/9router-unlimited", name: "9r" }] },
  ]);
});

test("restrictModelOptions is a no-op without an allowlist", () => {
  const options = [model("openai/gpt-5", [{ value: "openai/gpt-5", name: "gpt-5" }])];
  expect(restrictModelOptions(options, undefined)).toBe(options);
});

test("disallowedCurrentModel reports a current model outside the allowlist", () => {
  expect(disallowedCurrentModel([model("openai/gpt-5", [])], allowed)).toBe("openai/gpt-5");
  expect(disallowedCurrentModel([model("9router/9router-unlimited", [])], allowed)).toBeUndefined();
  expect(disallowedCurrentModel(null, allowed)).toBeUndefined();
});
