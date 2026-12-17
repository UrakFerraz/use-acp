import { describe, expect, it } from "vitest";
import { FACTORY_OUTPUTS_KEY, factoryOutputs } from "./factory-meta.ts";

const SHA = "a".repeat(40);

describe("factoryOutputs", () => {
  it("reads a run's outputs from its closing line", () => {
    const released = {
      sha: SHA,
      from: "b".repeat(40),
      base: "c".repeat(40),
      url: "https://lp.example",
    };
    expect(
      factoryOutputs({ _meta: { [FACTORY_OUTPUTS_KEY]: { branch: "aos/x", released } } }),
    ).toEqual({ branch: "aos/x", released });
  });

  it("is null without them, and drops malformed fields", () => {
    expect(factoryOutputs({})).toBeNull();
    expect(factoryOutputs({ _meta: null })).toBeNull();
    expect(
      factoryOutputs({
        _meta: {
          [FACTORY_OUTPUTS_KEY]: {
            branch: 3,
            released: { sha: SHA },
            reverted: { from: SHA, to: SHA },
          },
        },
      }),
    ).toEqual({ reverted: { from: SHA, to: SHA } });
  });
});
