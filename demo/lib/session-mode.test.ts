import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { expect, test } from "vitest";
import { modeFromConfigOptions } from "./session-mode.js";

const openCodeMode: SessionConfigOption = {
  id: "mode",
  name: "Session Mode",
  category: "mode",
  type: "select",
  currentValue: "build",
  options: [
    { value: "build", name: "build", description: "Default agent" },
    { value: "plan", name: "plan" },
  ],
};

test("maps a mode config option to the legacy mode state", () => {
  expect(modeFromConfigOptions([openCodeMode])).toEqual({
    configId: "mode",
    state: {
      currentModeId: "build",
      availableModes: [
        { id: "build", name: "build", description: "Default agent" },
        { id: "plan", name: "plan", description: undefined },
      ],
    },
  });
});

test("falls back to the 'mode' id when the category is missing", () => {
  const { category: _, ...uncategorized } = openCodeMode;
  expect(modeFromConfigOptions([uncategorized as SessionConfigOption])?.state.currentModeId).toBe(
    "build",
  );
});

test("flattens grouped mode options", () => {
  const grouped = {
    ...openCodeMode,
    options: [{ group: "g", name: "G", options: [{ value: "plan", name: "plan" }] }],
  } as SessionConfigOption;
  expect(modeFromConfigOptions([grouped])?.state.availableModes.map((m) => m.id)).toEqual(["plan"]);
});

test("returns undefined without a mode option", () => {
  const model = { ...openCodeMode, id: "model", category: "model" } as SessionConfigOption;
  expect(modeFromConfigOptions([model])).toBeUndefined();
  expect(modeFromConfigOptions(null)).toBeUndefined();
});
