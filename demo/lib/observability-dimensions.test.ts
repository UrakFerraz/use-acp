import { describe, expect, test } from "vitest";
import {
  effortRank,
  groupColor,
  groupLabel,
  harnessStyle,
  modelEffortLabel,
  seriesColor,
  vendorStyle,
} from "./observability-dimensions.js";

describe("observability dimensions", () => {
  test("known harnesses and vendors have names and palette colors", () => {
    expect(harnessStyle("software-factory")).toEqual({
      label: "Software Factory",
      color: "var(--factory-reviewer)",
    });
    expect(vendorStyle("anthropic").label).toBe("Anthropic");
    expect(vendorStyle("openai").color).not.toBe(vendorStyle("google").color);
  });

  test("an unknown value keeps its own name, in the neutral color", () => {
    expect(harnessStyle("my-harness")).toEqual({
      label: "My Harness",
      color: "var(--factory-neutral)",
    });
    expect(vendorStyle(null).label).toBe("Unknown vendor");
  });

  test("efforts order low < medium < high, unknown ones last, none first", () => {
    const sorted = ["high", "weird", "low", null, "medium"].sort(
      (a, b) => effortRank(a) - effortRank(b),
    );
    expect(sorted).toEqual([null, "low", "medium", "high", "weird"]);
  });

  test("model and effort read as one label", () => {
    expect(modelEffortLabel("sonnet", "high")).toBe("sonnet · high");
    expect(modelEffortLabel("sonnet", null)).toBe("sonnet");
    expect(modelEffortLabel(null, "low")).toBe("Low");
    expect(modelEffortLabel(null, null)).toBeNull();
  });

  test("group labels and colors follow the dimension", () => {
    expect(groupLabel("vendor", "google", null)).toBe("Google");
    expect(groupLabel("effort", null, null)).toBe("No effort");
    expect(groupLabel("context", "s1:geo", "GEO")).toBe("GEO");
    expect(groupLabel("model", null, null)).toBe("No model");
    expect(groupColor("vendor", "anthropic")).toBe("var(--factory-planner)");
    expect(groupColor("model", "sonnet")).toBeNull();
  });

  test("series colors cycle", () => {
    expect(seriesColor(0)).toBe(seriesColor(6));
    expect(seriesColor(0)).not.toBe(seriesColor(1));
  });
});
