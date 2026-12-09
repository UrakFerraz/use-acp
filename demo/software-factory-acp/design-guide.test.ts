import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checklistItems,
  DesignGuideError,
  guideChecklist,
  guideSection,
  loadDesignGuide,
  parseGuideRules,
} from "./design-guide.ts";
import { TEST_DESIGN_GUIDE } from "./test-support.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "factory-design-guide-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const ROSTER = { design: { guide: "DESIGN/DESIGN.md" } };

function write(text: string): void {
  mkdirSync(join(dir, "DESIGN"), { recursive: true });
  writeFileSync(join(dir, "DESIGN/DESIGN.md"), text);
}

describe("parseGuideRules", () => {
  it("reads the landing anatomy, the carousel and the reference routes", () => {
    expect(parseGuideRules(TEST_DESIGN_GUIDE.text)).toEqual({
      landing: { opens_with: "hero", closes_with: "cta-band", min_sections: 3 },
      carousel: "swiper-carousel",
      reference_routes: ["/lancamentos"],
    });
  });

  it("a guide without frontmatter has no rules, only prose", () => {
    expect(parseGuideRules("# Guide\n\nQuiet pages.\n")).toEqual({
      landing: {},
      reference_routes: [],
    });
  });

  it("names the guide and the field when the frontmatter breaks the contract", () => {
    expect(() =>
      parseGuideRules("---\nlanding:\n  min_sections: none\n---\n# G\n", "DESIGN/DESIGN.md"),
    ).toThrow(/DESIGN\/DESIGN\.md: .*landing\.min_sections/);
    expect(() => parseGuideRules("---\nreference_routes: [lancamentos]\n---\n")).toThrow(
      DesignGuideError,
    );
  });

  it("refuses frontmatter that isn't YAML", () => {
    expect(() => parseGuideRules("---\nlanding: [hero\n---\n")).toThrow(/not valid YAML/);
  });
});

describe("loadDesignGuide", () => {
  it("is undefined when the roster names no guide", () => {
    expect(loadDesignGuide({ design: null }, dir)).toBeUndefined();
    expect(loadDesignGuide({}, dir)).toBeUndefined();
  });

  it("reads the guide the roster names, with its rules", () => {
    write(TEST_DESIGN_GUIDE.text);
    const guide = loadDesignGuide(ROSTER, dir);
    expect(guide?.path).toBe("DESIGN/DESIGN.md");
    expect(guide?.text).toBe(TEST_DESIGN_GUIDE.text);
    expect(guide?.rules.carousel).toBe("swiper-carousel");
  });

  it("a guide the roster names and the workspace lacks says what to write", () => {
    expect(() => loadDesignGuide(ROSTER, dir)).toThrow(DesignGuideError);
    expect(() => loadDesignGuide(ROSTER, dir)).toThrow(/landing\.opens_with/);
  });

  it("the brief's section carries the whole guide under one heading", () => {
    write(TEST_DESIGN_GUIDE.text);
    const section = guideSection(
      loadDesignGuide(ROSTER, dir) as NonNullable<ReturnType<typeof loadDesignGuide>>,
    );
    expect(section).toMatch(/^\n\n## Design guide \(`DESIGN\/DESIGN\.md`\)\n/);
    expect(section).toContain("carousel: swiper-carousel");
    expect(section).toContain("# Test design guide");
  });
});

describe("component_checklist", () => {
  const guide = (frontmatter: string) =>
    `---\n${frontmatter}\n---\n# G\n\n## Design QA checklist\n\n1. One.\n2. Two.\n3. Three.\n4. Four.\n`;
  const load = (frontmatter: string) => {
    write(guide(frontmatter));
    return loadDesignGuide(ROSTER, dir);
  };

  it("names the checklist items a single component is held to", () => {
    expect(parseGuideRules(guide("component_checklist: [2, 4]")).component_checklist).toEqual([
      2, 4,
    ]);
    expect(parseGuideRules(guide("carousel: x")).component_checklist).toBeUndefined();
    expect(() => parseGuideRules(guide("component_checklist: [0]"))).toThrow(DesignGuideError);
  });

  it("a landing is held to every item, a component to the subset when the guide has one", () => {
    const withSubset = load("component_checklist: [2, 4, 9]");
    expect(checklistItems(withSubset, "landing")).toEqual([1, 2, 3, 4]);
    expect(checklistItems(withSubset, "component")).toEqual([2, 4]);
    expect(checklistItems(load("carousel: x"), "component")).toEqual([1, 2, 3, 4]);
    expect(checklistItems(undefined, "component")).toEqual([]);
  });
});

describe("guideChecklist", () => {
  it("reads the numbered items under the checklist heading, a wrapped line joined to its item", () => {
    const text = [
      "# Guide",
      "",
      "## Voice",
      "",
      "1. Not a checklist item",
      "",
      "## Design QA checklist",
      "",
      "Checked at three widths.",
      "",
      "1. Opens with a hero.",
      "2. Every carousel is a SwiperCarousel,",
      "   with the counter.",
      "",
      "## After",
      "",
      "3. Not one either",
    ].join("\n");
    expect(guideChecklist(text)).toEqual([
      "Opens with a hero.",
      "Every carousel is a SwiperCarousel, with the counter.",
    ]);
  });

  it("a guide without the section has no checklist", () => {
    expect(guideChecklist(TEST_DESIGN_GUIDE.text)).toEqual([]);
  });
});
