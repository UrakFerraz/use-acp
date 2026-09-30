import { describe, expect, it } from "vitest";
import { factoryHash, parseFactoryHash } from "./factory-route.js";

describe("factory routes", () => {
  it("parses the grid, a run and a phase", () => {
    expect(parseFactoryHash("#/factory")).toEqual({ page: "runs" });
    expect(parseFactoryHash("#/factory/")).toEqual({ page: "runs" });
    expect(parseFactoryHash("#/factory/ab12cd34")).toEqual({
      page: "run",
      adwId: "ab12cd34",
      phaseId: null,
    });
    expect(parseFactoryHash("#/factory/ab12cd34/ab12cd34_03_build")).toEqual({
      page: "run",
      adwId: "ab12cd34",
      phaseId: "ab12cd34_03_build",
    });
  });

  it("is null for anything that isn't a factory hash", () => {
    expect(parseFactoryHash("")).toBeNull();
    expect(parseFactoryHash("#/factoryx")).toBeNull();
    expect(parseFactoryHash("#/observability")).toBeNull();
  });

  it("round-trips", () => {
    for (const hash of ["#/factory", "#/factory/a1", "#/factory/a1/a1_02_plan"]) {
      const route = parseFactoryHash(hash);
      expect(route && factoryHash(route)).toBe(hash);
    }
  });
});
