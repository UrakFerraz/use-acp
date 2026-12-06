import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CATALOG_DEMOS,
  componentDocumented,
  draftOnly,
  landingDir,
  missingDocumented,
  qaConsistent,
  registeredSections,
  reuseConsidered,
  SECTION_REGISTRY,
  sectionsRegistered,
} from "./design-system-gates.ts";

let workspace: string;
const ctx = () => ({ workspace });

function put(path: string, text: string): void {
  mkdirSync(dirname(join(workspace, path)), { recursive: true });
  writeFileSync(join(workspace, path), text);
}

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "ds-gates-"));
  put(
    SECTION_REGISTRY,
    `export const SECTIONS = {\n  'portinari-sections.cta-band': { populate, render },\n  "portinari-sections.quote": { populate, render },\n};\n`,
  );
  put(
    CATALOG_DEMOS,
    `export const DEMOS = {\n  'cta-band': () => import('./sections/cta-band.demo'),\n};\n`,
  );
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

describe("registeredSections", () => {
  it("reads the uids the registry maps", () => {
    expect(registeredSections(workspace)).toEqual([
      "portinari-sections.cta-band",
      "portinari-sections.quote",
    ]);
  });
});

describe("reuseConsidered", () => {
  it("fails a create plan that considered nothing", async () => {
    const report = await reuseConsidered.run({ mode: "create", reuse: [] }, ctx());
    expect(report.passed).toBe(false);
    expect(report.violations[0]).toMatch(/considered/);
  });

  it("passes a create plan that names what it looked at, and any adopt plan", async () => {
    const create = { mode: "create", reuse: [{ component: "cta-band", used: false }] };
    expect((await reuseConsidered.run(create, ctx())).passed).toBe(true);
    expect((await reuseConsidered.run({ mode: "adopt", reuse: [] }, ctx())).passed).toBe(true);
  });
});

describe("componentDocumented", () => {
  it("passes when the doc, the demo and the catalog-demos entry exist", async () => {
    put("next/components/portinari/sections/cta-band.md", "# CtaBand");
    put("next/components/portinari/sections/cta-band.demo.tsx", "export default 1");
    const report = await componentDocumented("cta-band").run({}, ctx());
    expect(report.violations).toEqual([]);
  });

  it("accepts a catalog-demos key Prettier left unquoted", async () => {
    put("next/components/portinari/sections/manifesto.md", "# Manifesto");
    put("next/components/portinari/sections/manifesto.demo.tsx", "export default 1");
    put(
      CATALOG_DEMOS,
      "export const DEMOS = {\n  'cta-band': () => import('./a'),\n  manifesto: () => import('./b'),\n};\n",
    );
    expect((await componentDocumented("manifesto").run({}, ctx())).violations).toEqual([]);
    // a key that merely ends with the slug is not the slug
    expect((await componentDocumented("festo").run({}, ctx())).violations).toContainEqual(
      expect.stringContaining("no 'festo' entry"),
    );
  });

  it("names each missing piece", async () => {
    put("next/components/portinari/sections/quote.md", "# Quote");
    const report = await componentDocumented("quote").run({}, ctx());
    expect(report.violations).toEqual([
      expect.stringContaining("quote.demo.tsx"),
      expect.stringContaining("/design-system/quote is a 404"),
    ]);
  });
});

describe("sectionsRegistered", () => {
  it("passes a page made of registered sections", async () => {
    const plan = {
      sections: [{ uid: "portinari-sections.quote" }, { uid: "portinari-sections.cta-band" }],
    };
    expect((await sectionsRegistered.run(plan, ctx())).passed).toBe(true);
  });

  it("fails an unregistered section and an empty page", async () => {
    const unknown = { sections: [{ uid: "portinari-sections.pricing" }] };
    expect((await sectionsRegistered.run(unknown, ctx())).violations[0]).toMatch(
      /missing_components/,
    );
    expect((await sectionsRegistered.run({ sections: [] }, ctx())).passed).toBe(false);
  });
});

describe("missingDocumented", () => {
  const missing = [{ name: "pricing-table" }, { name: "faq" }];

  it("passes when MISSING-COMPONENTS.md names every missing component", async () => {
    put(`${landingDir("verao")}/MISSING-COMPONENTS.md`, "# Missing\n## pricing-table\n## FAQ\n");
    expect((await missingDocumented("verao", missing).run({}, ctx())).passed).toBe(true);
  });

  it("fails when the file is missing or leaves one out", async () => {
    expect((await missingDocumented("verao", missing).run({}, ctx())).violations).toHaveLength(3);
    put(`${landingDir("verao")}/MISSING-COMPONENTS.md`, "## pricing-table\n");
    expect((await missingDocumented("verao", missing).run({}, ctx())).violations).toEqual([
      expect.stringContaining("faq"),
    ]);
  });
});

describe("draftOnly", () => {
  it("passes a draft with its document id", async () => {
    const report = await draftOnly.run({ content_status: "draft", document_id: "abc" }, ctx());
    expect(report.passed).toBe(true);
  });

  it("fails anything published, and a draft without an id", async () => {
    const published = await draftOnly.run({ content_status: "published", document_id: "a" }, ctx());
    expect(published.violations[0]).toMatch(/never publish/);
    expect((await draftOnly.run({ content_status: "draft" }, ctx())).passed).toBe(false);
  });
});

describe("qaConsistent", () => {
  it("passes a pass with no blocking problem and screenshots that exist", async () => {
    put(".factory/runtime/qa/1440.png", "png");
    const qa = {
      passed: true,
      checked_urls: ["http://localhost:3000/x"],
      problems: [{ problem: "tight spacing", severity: "minor" }],
      screenshots: [".factory/runtime/qa/1440.png"],
    };
    expect((await qaConsistent.run(qa, ctx())).violations).toEqual([]);
  });

  it("fails a pass with a blocking problem, a fail with none, and a missing screenshot", async () => {
    const urls = { checked_urls: ["u"] };
    const passWithBlocker = { ...urls, passed: true, problems: [{ problem: "overflow" }] };
    expect((await qaConsistent.run(passWithBlocker, ctx())).passed).toBe(false);
    const failWithNothing = { ...urls, passed: false, problems: [] };
    expect((await qaConsistent.run(failWithNothing, ctx())).passed).toBe(false);
    const lostShot = { ...urls, passed: true, problems: [], screenshots: ["/nope/1.png"] };
    expect((await qaConsistent.run(lostShot, ctx())).violations).toEqual([
      expect.stringContaining("screenshot not found"),
    ]);
  });
});
