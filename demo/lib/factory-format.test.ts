import { describe, expect, it } from "vitest";
import { axisTicks, fmtCost, fmtDuration, fmtOffset, fmtTokens } from "./factory-format.js";

describe("factory-format", () => {
  it("formats durations at every scale", () => {
    expect(fmtDuration(420)).toBe("0.42s");
    expect(fmtDuration(12_345)).toBe("12.3s");
    expect(fmtDuration(125_000)).toBe("2m 05s");
    expect(fmtDuration(3_780_000)).toBe("1h 03m");
    expect(fmtDuration(null)).toBe("—");
  });

  it("formats axis offsets compactly", () => {
    expect(fmtOffset(0)).toBe("0s");
    expect(fmtOffset(30_000)).toBe("30s");
    expect(fmtOffset(60_000)).toBe("1m");
    expect(fmtOffset(90_000)).toBe("1m30s");
    expect(fmtOffset(3_900_000)).toBe("1h05m");
  });

  it("formats tokens and cost, with a dash for nothing reported", () => {
    expect(fmtTokens(950)).toBe("950");
    expect(fmtTokens(12_345)).toBe("12k");
    expect(fmtTokens(1_234)).toBe("1.2k");
    expect(fmtTokens(1_230_000)).toBe("1.23M");
    expect(fmtCost(0)).toBe("—");
    expect(fmtCost(0.0042)).toBe("$0.0042");
    expect(fmtCost(3.5)).toBe("$3.50");
  });

  it("picks clean tick steps within the tick budget", () => {
    expect(axisTicks(95_000, 6).map((t) => t.label)).toEqual(["0s", "30s", "1m", "1m30s"]);
    expect(axisTicks(9_000, 6).map((t) => t.label)).toEqual(["0s", "2s", "4s", "6s", "8s"]);
    expect(axisTicks(0)).toEqual([{ offsetMs: 0, label: "0s" }]);
  });
});
