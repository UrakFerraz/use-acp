import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentColor, OWNER_COLORS, ownerStyle } from "./factory-palette.js";

describe("ownerStyle", () => {
  it("draws the engineer and git neutral, quality in its slot, known agents in theirs", () => {
    expect(ownerStyle({ kind: "engineer", owner: "dan" })).toEqual({
      color: "var(--factory-neutral)",
      icon: "engineer",
    });
    expect(ownerStyle({ kind: "code", owner: "git" }).icon).toBe("git");
    expect(ownerStyle({ kind: "code", owner: "quality" })).toEqual({
      color: "var(--factory-quality)",
      icon: "quality",
    });
    expect(ownerStyle({ kind: "agent", owner: "reviewer" }, { reviewer: "#ff0000" }).color).toBe(
      "var(--factory-reviewer)",
    );
  });

  it("an unknown agent takes its configured color, else the fallback", () => {
    expect(ownerStyle({ kind: "agent", owner: "auditor" }, { auditor: "#123456" }).color).toBe(
      "#123456",
    );
    expect(
      ownerStyle({ kind: "agent", owner: "auditor" }, { auditor: "not a color" }).color,
    ).toMatch(/^#/);
  });

  it("agentColor prefers a configured hex", () => {
    expect(agentColor("planner", "#abcdef")).toBe("#abcdef");
    expect(agentColor("planner")).toBe(OWNER_COLORS.planner.dark);
  });

  it("global.css defines every owner variable, in both themes, with the same values", () => {
    const css = readFileSync(join(import.meta.dirname, "..", "global.css"), "utf8");
    const dark = css.slice(css.indexOf(".dark {"));
    const light = css.slice(css.indexOf(":root {"), css.indexOf(".dark {"));
    for (const [owner, { light: l, dark: d }] of Object.entries(OWNER_COLORS)) {
      expect(light).toContain(`--factory-${owner}: ${l};`);
      expect(dark).toContain(`--factory-${owner}: ${d};`);
    }
  });
});
