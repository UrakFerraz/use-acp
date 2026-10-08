import { describe, expect, test } from "vitest";
import type { NewioConfigOptions } from "../../../backend/src/newio/contract.ts";
import { effortChoices, modelChoices } from "./runtime-choices";

const reported: NewioConfigOptions = {
  models: [
    { value: "opus", name: "Opus" },
    { value: "haiku", name: "Haiku" },
  ],
  efforts: {
    opus: [
      { value: "low", name: "Low" },
      { value: "high", name: "High" },
    ],
    haiku: [{ value: "low", name: "Low" }],
  },
};

describe("modelChoices", () => {
  test("lists what the program offered", () => {
    expect(modelChoices(reported, "opus").map((o) => o.value)).toEqual(["opus", "haiku"]);
    expect(modelChoices(null, null)).toEqual([]);
  });

  test("keeps a saved model the program did not list", () => {
    expect(modelChoices(reported, "sonnet")).toContainEqual({ value: "sonnet", name: "sonnet" });
  });
});

describe("effortChoices", () => {
  test("follows the model", () => {
    expect(effortChoices(reported, "opus", null).map((o) => o.value)).toEqual(["low", "high"]);
    expect(effortChoices(reported, "haiku", null).map((o) => o.value)).toEqual(["low"]);
  });

  test("offers every level seen when no model is set, or the model is unknown", () => {
    expect(effortChoices(reported, null, null).map((o) => o.value)).toEqual(["low", "high"]);
    expect(effortChoices(reported, "sonnet", null).map((o) => o.value)).toEqual(["low", "high"]);
  });

  test("keeps a saved level the model does not list", () => {
    expect(effortChoices(reported, "haiku", "max").map((o) => o.value)).toEqual(["low", "max"]);
  });

  test("is empty for a program without effort levels", () => {
    expect(effortChoices({ models: reported.models, efforts: {} }, "opus", null)).toEqual([]);
  });
});
