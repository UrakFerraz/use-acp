import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import {
  configChangesToApply,
  currentModelName,
  readSavedConfigs,
  readSeenOptions,
  storeSavedConfigs,
  storeSeenOptions,
  withSavedValues,
} from "./agent-config.js";

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

const throwingStore = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("full");
  },
};

const model: SessionConfigOption = {
  type: "select",
  id: "model",
  name: "Model",
  category: "model",
  currentValue: "a",
  options: [
    { value: "a", name: "Model A" },
    { value: "b", name: "Model B" },
  ],
};
const grouped: SessionConfigOption = {
  type: "select",
  id: "model",
  name: "Model",
  category: "model",
  currentValue: "y",
  options: [
    { group: "one", name: "One", options: [{ value: "x", name: "X" }] },
    { group: "two", name: "Two", options: [{ value: "y", name: "Y" }] },
  ],
};
const fast: SessionConfigOption = {
  type: "boolean",
  id: "fast",
  name: "Fast mode",
  currentValue: false,
};

describe("withSavedValues", () => {
  it("puts the saved value in place of the current one", () => {
    const [option] = withSavedValues([model], { model: "b" });
    expect(option).toMatchObject({ currentValue: "b" });
  });

  it("ignores a value the option does not offer, or of the wrong kind", () => {
    expect(withSavedValues([model, fast], { model: "gone", fast: "yes" })).toEqual([model, fast]);
  });

  it("returns the options as they are with nothing saved", () => {
    expect(withSavedValues([model], undefined)).toEqual([model]);
  });

  it("does not modify its input", () => {
    withSavedValues([model], { model: "b" });
    expect(model.currentValue).toBe("a");
  });
});

describe("configChangesToApply", () => {
  it("returns what differs, booleans included", () => {
    expect(configChangesToApply([model, fast], { model: "b", fast: true })).toEqual([
      { configId: "model", value: "b" },
      { configId: "fast", value: true },
    ]);
  });

  it("returns nothing when saved matches the session", () => {
    expect(configChangesToApply([model, fast], { model: "a", fast: false })).toEqual([]);
  });

  it("skips unknown ids and choices the agent no longer offers", () => {
    expect(configChangesToApply([model], { model: "gone", other: "x" })).toEqual([]);
  });

  it("finds a choice inside a group", () => {
    expect(configChangesToApply([grouped], { model: "x" })).toEqual([
      { configId: "model", value: "x" },
    ]);
  });

  it("returns nothing when nothing is saved", () => {
    expect(configChangesToApply([model], undefined)).toEqual([]);
  });
});

describe("currentModelName", () => {
  it("names the current model, in plain and grouped lists", () => {
    expect(currentModelName([model])).toBe("Model A");
    expect(currentModelName([grouped])).toBe("Y");
  });

  it("is null without a model option or a matching choice", () => {
    expect(currentModelName([fast])).toBeNull();
    expect(currentModelName(null)).toBeNull();
    expect(
      currentModelName([{ ...model, currentValue: "gone" } as SessionConfigOption]),
    ).toBeNull();
  });
});

describe("storage", () => {
  it("round-trips saved values and seen options", () => {
    const store = memoryStore();
    storeSavedConfigs({ claude: { model: "b", fast: true } }, store);
    storeSeenOptions({ claude: [model, fast] }, store);
    expect(readSavedConfigs(store)).toEqual({ claude: { model: "b", fast: true } });
    expect(readSeenOptions(store)).toEqual({ claude: [model, fast] });
  });

  it("drops malformed entries and survives bad JSON", () => {
    expect(
      readSavedConfigs(
        memoryStore({
          "acp-demo:config-by-agent": JSON.stringify({ a: { m: "x", n: 3 }, b: "no", c: [] }),
        }),
      ),
    ).toEqual({ a: { m: "x" } });
    expect(
      readSeenOptions(
        memoryStore({
          "acp-demo:options-by-agent": JSON.stringify({ a: [model, { id: 1 }, "x"], b: "no" }),
        }),
      ),
    ).toEqual({ a: [model] });
    expect(readSavedConfigs(memoryStore({ "acp-demo:config-by-agent": "{oops" }))).toEqual({});
    expect(readSeenOptions(memoryStore({ "acp-demo:options-by-agent": "[]" }))).toEqual({});
  });

  it("never throws when storage is blocked or missing", () => {
    expect(readSavedConfigs(throwingStore)).toEqual({});
    expect(readSeenOptions(throwingStore)).toEqual({});
    expect(() => storeSavedConfigs({}, throwingStore)).not.toThrow();
    expect(() => storeSeenOptions({}, null)).not.toThrow();
  });
});
