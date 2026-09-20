import { describe, expect, it } from "vitest";
import {
  DEFAULT_REPORT_NAME,
  GEO_WEIGHTS,
  geoRating,
  geoScore,
  reportFileName,
  scoreTable,
} from "./geo.ts";

const PERFECT = {
  citability: 100,
  brand: 100,
  eeat: 100,
  technical: 100,
  schema: 100,
  platform: 100,
};

describe("geoScore", () => {
  it("weighs the categories the way the geo-audit skill does", () => {
    expect(GEO_WEIGHTS.reduce((sum, w) => sum + w.weight, 0)).toBeCloseTo(1);
    expect(geoScore(PERFECT).overall).toBe(100);
    expect(geoScore({ ...PERFECT, citability: 0, brand: 0 }).overall).toBe(55);
  });

  it("matches the formula on mixed scores", () => {
    // 80*.25 + 60*.20 + 70*.20 + 90*.15 + 40*.10 + 50*.10 = 68.5
    const result = geoScore({
      citability: 80,
      brand: 60,
      eeat: 70,
      technical: 90,
      schema: 40,
      platform: 50,
    });
    expect(result.overall).toBe(68.5);
    expect(result.rating).toBe("Fair");
  });

  it("keeps a teammate's out-of-range score from skewing the composite", () => {
    expect(geoScore({ ...PERFECT, citability: 120 }).overall).toBe(100);
    expect(geoScore({ ...PERFECT, citability: -50 }).rows[0]?.score).toBe(0);
  });

  it("rates each band at its boundary", () => {
    expect([90, 75, 60, 40, 0, 39.9].map(geoRating)).toEqual([
      "Excellent",
      "Good",
      "Fair",
      "Poor",
      "Critical",
      "Critical",
    ]);
  });
});

describe("scoreTable", () => {
  it("renders the report's breakdown, weights as percentages", () => {
    const table = scoreTable(geoScore(PERFECT));
    expect(table).toContain("| AI Citability | 100/100 | 25% | 25 |");
    expect(table).toContain("| Schema & Structured Data | 100/100 | 10% | 10 |");
    expect(table).toContain("**Overall GEO Score** | | | **100/100 (Excellent)**");
  });
});

describe("reportFileName", () => {
  it("defaults, and keeps the name a markdown file", () => {
    expect(reportFileName(undefined)).toBe(DEFAULT_REPORT_NAME);
    expect(reportFileName("  ")).toBe(DEFAULT_REPORT_NAME);
    expect(reportFileName("audit")).toBe("audit.md");
    expect(reportFileName("site-audit.md")).toBe("site-audit.md");
  });

  it("refuses to point anywhere but the workspace root", () => {
    expect(reportFileName("../../etc/passwd")).toBe("passwd.md");
    expect(reportFileName("/etc/shadow")).toBe("shadow.md");
    expect(reportFileName("../.bashrc")).toBe(DEFAULT_REPORT_NAME);
    expect(reportFileName("a/b/c.md")).toBe("c.md");
  });
});
