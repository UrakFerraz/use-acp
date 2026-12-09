import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DesignGuideRules } from "./design-guide.ts";
import {
  CATALOG,
  CATALOG_DEMOS,
  carouselRule,
  catalogItems,
  componentAsSection,
  componentDocumented,
  componentTarget,
  consoleClean,
  consoleErrors,
  contentFor,
  designChecklist,
  draftOnly,
  landingAnatomy,
  landingBuilt,
  landingDir,
  landingSchemaPath,
  landingTarget,
  missingDescribed,
  missingDocumented,
  PLAYWRIGHT_OUTPUT,
  PORTINARI_DIR,
  PORTINARI_ROUTES,
  qaConsistent,
  registeredSections,
  reuseConsidered,
  SECTION_REGISTRY,
  sectionComponentPath,
  sectionsResolvable,
  sectionsWired,
} from "./design-system-gates.ts";

let workspace: string;

const LANDING_PAGE = [
  "import { LandingPage, landingMetadata } from '@/components/portinari/sections/landing-page';",
  "export const instant = false;",
  "const SINGLE_TYPE = 'verao';",
  "export const generateMetadata = () => landingMetadata(SINGLE_TYPE);",
  "export default function VeraoPage() { return <LandingPage singleType={SINGLE_TYPE} />; }",
  "",
].join("\n");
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

describe("componentTarget", () => {
  const ref = (name: string) => ["$", "{", name, "}"].join("");
  const CATALOG_TEXT = [
    "const C = 'components/portinari';",
    "const FEED = 'app/(portinari)/feed/_sections';",
    "export const CATALOG = [",
    "  {",
    "    slug: 'cta-band',",
    `    file: \`${ref("C")}/sections/cta-band.tsx\`,`,
    "    strapi: 'portinari-sections.cta-band',",
    "  },",
    "  {",
    "    slug: 'feed-hero',",
    `    file: \`${ref("FEED")}/hero.tsx\`,`,
    "    pageOnly: true,",
    "  },",
    "  {",
    "    slug: 'feature',",
    `    file: \`${ref("C")}/sections/feature.tsx\`,`,
    "  },",
    "];",
    "",
  ].join("\n");
  const plan = (extra: Record<string, unknown> = {}) => ({
    verdict: "build",
    mode: "create",
    component: "quote-band",
    kind: "section",
    strapi_uids: ["portinari-sections.quote-band"],
    ...extra,
  });
  const run = (envelope: Record<string, unknown>) => componentTarget.run(envelope, ctx());

  beforeEach(() => put(CATALOG, CATALOG_TEXT));

  it("passes a new section whose slug and uid are free", async () => {
    expect((await run(plan())).violations).toEqual([]);
  });

  it("refuses a create whose slug the catalog already has", async () => {
    const report = await run(
      plan({ component: "cta-band", strapi_uids: ["portinari-sections.cta-band"] }),
    );
    expect(report.violations[0]).toMatch(/already in .*catalog.*mode adopt/);
  });

  it("refuses a section whose uid the registry already maps", async () => {
    const report = await run(
      plan({ component: "quote", strapi_uids: ["portinari-sections.quote"] }),
    );
    expect(report.violations).toEqual([expect.stringContaining("already registered")]);
  });

  it("adopts a page-only entry under a free slug", async () => {
    const report = await run(
      plan({
        mode: "adopt",
        adopt_from: "feed-hero",
        component: "hero",
        strapi_uids: ["portinari-sections.hero"],
      }),
    );
    expect(report.violations).toEqual([]);
  });

  it("refuses an adoption from an entry that is not page-only, and lists the ones that are", async () => {
    const report = await run(
      plan({
        mode: "adopt",
        adopt_from: "cta-band",
        component: "hero",
        strapi_uids: ["portinari-sections.hero"],
      }),
    );
    expect(report.violations).toEqual([
      expect.stringMatching(/"cta-band" is not a page-only.*feed-hero/),
    ]);
  });

  it("adopts an existing component that is not page-only, without adopt_from", async () => {
    const report = await run(
      plan({ mode: "adopt", component: "feature", strapi_uids: ["portinari-sections.feature"] }),
    );
    expect(report.violations).toEqual([]);
  });

  it("refuses an adopt of a component the catalog doesn't have", async () => {
    const report = await run(plan({ mode: "adopt" }));
    expect(report.violations).toEqual([expect.stringContaining("nothing to adopt")]);
  });

  it("makes a section list its Strapi component", async () => {
    const report = await run(plan({ strapi_uids: [] }));
    expect(report.violations).toEqual([expect.stringContaining("portinari-sections.quote-band")]);
    expect((await run(plan({ kind: "primitive", strapi_uids: [] }))).passed).toBe(true);
  });

  it("lets an unclear plan through when it asks a question, and not when it doesn't", async () => {
    const unclear = { verdict: "unclear", component: "" };
    expect((await run({ ...unclear, question: "Which component?" })).passed).toBe(true);
    expect((await run(unclear)).violations[0]).toMatch(/question/);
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

describe("landingBuilt", () => {
  const sections = ["portinari-sections.cta-band", "portinari-sections.quote"];
  const schema = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      kind: "singleType",
      options: { draftAndPublish: true },
      attributes: {
        title: { type: "string" },
        dynamic_zone: { type: "dynamiczone", components: sections },
      },
      ...extra,
    });

  function built() {
    put(landingSchemaPath("verao"), schema());
    put(`${landingDir("verao")}/page.tsx`, LANDING_PAGE);
    put(PORTINARI_ROUTES, "export const PORTINARI_PATHS = ['lancamentos', 'verao'] as const;\n");
  }

  it("fails a page that rebuilds the landing instead of rendering LandingPage, or may not block", async () => {
    built();
    put(
      `${landingDir("verao")}/page.tsx`,
      "export default async function Page() { return <main><SectionZone /></main>; }\n",
    );
    const report = await landingBuilt("verao", sections).run({}, ctx());
    expect(report.violations).toEqual([
      expect.stringContaining("does not render <LandingPage>"),
      expect.stringContaining("export const instant = false"),
    ]);
  });

  it("passes when the single type, its zone, the route and the proxy entry are all there", async () => {
    built();
    expect((await landingBuilt("verao", sections).run({}, ctx())).passed).toBe(true);
  });

  it("names everything that is missing on a page never built", async () => {
    const report = await landingBuilt("verao", sections).run({}, ctx());
    expect(report.violations).toEqual([expect.stringContaining("does not exist")]);
  });

  it("fails a collection type, a zone missing a planned section, and an unlisted route", async () => {
    built();
    put(
      landingSchemaPath("verao"),
      schema({
        kind: "collectionType",
        attributes: {
          dynamic_zone: { type: "dynamiczone", components: ["portinari-sections.cta-band"] },
        },
      }),
    );
    put(PORTINARI_ROUTES, "export const PORTINARI_PATHS = ['lancamentos'] as const;\n");
    const report = await landingBuilt("verao", sections).run({}, ctx());
    expect(report.violations).toEqual([
      expect.stringContaining("collectionType, not singleType"),
      expect.stringContaining("portinari-sections.quote"),
      expect.stringContaining("PORTINARI_PATHS"),
    ]);
  });

  it("fails a schema that is not JSON", async () => {
    built();
    put(landingSchemaPath("verao"), "{ kind: singleType");
    const report = await landingBuilt("verao", sections).run({}, ctx());
    expect(report.violations).toEqual([expect.stringContaining("not valid JSON")]);
  });
});

describe("contentFor", () => {
  it("passes only the landing's own single type", async () => {
    expect((await contentFor("verao").run({ single_type: "verao" }, ctx())).passed).toBe(true);
    expect((await contentFor("verao").run({ single_type: "home" }, ctx())).violations).toEqual([
      expect.stringContaining('"home" written'),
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

describe("consoleClean", () => {
  const PUBLISHED = "http://localhost:3000/verao";
  /**
   * A Playwright MCP console log that started at `start`: `[offset] [LEVEL] text` per entry,
   * and an entry's continuation lines (offset null) as they come, unprefixed
   */
  function browserLog(start: number, lines: [number | null, string][]): void {
    const stamp = new Date(start).toISOString().replace(/[:.]/g, "-");
    put(
      `${PLAYWRIGHT_OUTPUT}/console-${stamp}.log`,
      lines
        .map(([offset, text]) =>
          offset === null ? text : `[${String(offset).padStart(8)}ms] ${text}`,
        )
        .join("\n"),
    );
  }

  it("passes a clean console, the draft's own 404 and Next's dev noise on not-found pages", async () => {
    const since = Date.parse("2026-12-07T16:00:00.000Z");
    browserLog(since, [
      [10, "[INFO] %cDownload the React DevTools for a better development experience"],
      [20, "[WARNING] Route /verao is rendering with server caches disabled."],
      [
        30,
        `[ERROR] Failed to load resource: the server responded with a status of 404 (Not Found) @ ${PUBLISHED}:1`,
      ],
      [
        40,
        "[ERROR] Encountered a script tag while rendering React component. Scripts inside React",
      ],
      [
        50,
        "TypeError: Failed to execute 'measure' on 'Performance': '\u200bPage [Prerender]' cannot have a negative time stamp.",
      ],
    ]);
    expect(consoleErrors(workspace, { since, allow404: [PUBLISHED] })).toEqual([]);
    const report = await consoleClean({ since, allow404: [PUBLISHED] }).run(
      { passed: true },
      ctx(),
    );
    expect(report.passed).toBe(true);
  });

  it("refuses a pass when the browser logged an error, an uncaught one included", async () => {
    const since = Date.parse("2026-12-07T16:00:00.000Z");
    browserLog(since, [
      [10, '[ERROR] Error: Route "/verao": Next.js encountered uncached data during prerendering.'],
      [null, "    at fetchSingleType (about://React/Server/file.js:171:80)"],
      [30, "TypeError: Cannot read properties of undefined (reading 'map')"],
      [
        40,
        "[ERROR] Failed to load resource: the server responded with a status of 404 (Not Found) @ http://localhost:1337/uploads/x.jpg:1",
      ],
    ]);
    const errors = consoleErrors(workspace, { since, allow404: [PUBLISHED] });
    expect(errors.map((e) => e.text)).toEqual([
      expect.stringContaining("uncached data during prerendering"),
      expect.stringContaining("TypeError: Cannot read properties"),
      expect.stringContaining("uploads/x.jpg"),
    ]);
    const pass = await consoleClean({ since, allow404: [PUBLISHED] }).run({ passed: true }, ctx());
    expect(pass.violations).toEqual([expect.stringContaining("3 console error(s)")]);
    // QA that reported the failure is consistent: the fix round takes it from there
    const fail = await consoleClean({ since, allow404: [PUBLISHED] }).run({ passed: false }, ctx());
    expect(fail.passed).toBe(true);
  });

  it("counts only what was logged since the QA phase started, even in a log that spans phases", async () => {
    const start = Date.parse("2026-12-07T16:00:00.000Z");
    browserLog(start, [
      [1_000, "[ERROR] an error from the previous QA round"],
      [90_000, "[LOG] [HMR] connected"],
    ]);
    const since = start + 60_000;
    expect(consoleErrors(workspace, { since })).toEqual([]);
    expect(consoleErrors(workspace, { since: start })).toHaveLength(1);
  });

  it("passes when the browser wrote no log at all", async () => {
    const report = await consoleClean({ since: 0 }).run({ passed: true }, ctx());
    expect(report.passed).toBe(true);
  });
});

describe("catalog and in-run sections", () => {
  const ref = (name: string) => ["$", "{", name, "}"].join("");
  beforeEach(() => {
    put(
      CATALOG,
      [
        "const C = 'components/portinari';",
        "const MATER = 'app/(portinari)/mater/_sections';",
        "export const CATALOG: CatalogEntry[] = [",
        "  {",
        "    slug: 'cta-band',",
        "    name: 'CtaBand',",
        "    category: 'sections',",
        `    file: \`${ref("C")}/sections/cta-band.tsx\`,`,
        "    strapi: 'portinari-sections.cta-band',",
        "    summary:",
        "      'Closing band over a photo.',",
        "  },",
        "  {",
        "    slug: 'mater-gallery',",
        "    name: 'Gallery',",
        "    category: 'sections',",
        `    file: \`${ref("MATER")}/gallery.tsx\`,`,
        "    pageOnly: true,",
        "    summary: 'Mosaic (/mater only).',",
        "  },",
        "  {",
        "    slug: 'button',",
        "    name: 'Button',",
        "    category: 'actions',",
        "    file: 'components/portinari/actions/button.tsx',",
        "    summary: 'A button.',",
        "  },",
        "];",
        "",
      ].join("\n"),
    );
  });

  it("reads every entry, resolving the file's constant prefixes", () => {
    expect(catalogItems(workspace)).toEqual([
      {
        slug: "cta-band",
        file: "components/portinari/sections/cta-band.tsx",
        strapi: "portinari-sections.cta-band",
        pageOnly: false,
      },
      {
        slug: "mater-gallery",
        file: "app/(portinari)/mater/_sections/gallery.tsx",
        strapi: undefined,
        pageOnly: true,
      },
      {
        slug: "button",
        file: "components/portinari/actions/button.tsx",
        strapi: undefined,
        pageOnly: false,
      },
    ]);
  });

  describe("sectionsResolvable", () => {
    const run = (sections: unknown[], extra: Record<string, unknown> = {}) =>
      sectionsResolvable.run({ verdict: "build", sections, ...extra }, ctx());

    it("passes registered sections, a page-only one adopted and a new one, each with a spec", async () => {
      const report = await run([
        {
          uid: "portinari-sections.gallery",
          source: "adopt",
          adopt_from: "mater-gallery",
          spec: "props",
        },
        { uid: "portinari-sections.quote" },
        { uid: "portinari-sections.faq", source: "new", spec: "items: question, answer" },
        { uid: "portinari-sections.cta-band", source: "registered" },
      ]);
      expect(report.violations).toEqual([]);
    });

    it("a registered section the registry lacks says to adopt or build it", async () => {
      const report = await run([{ uid: "portinari-sections.pricing" }]);
      expect(report.violations[0]).toMatch(/mark it adopt .* or new/);
    });

    it("an adoption needs a page-only source and a spec, and a free uid", async () => {
      const report = await run([
        { uid: "portinari-sections.cta-band", source: "adopt", adopt_from: "cta-band" },
      ]);
      expect(report.violations).toEqual([
        expect.stringContaining("already registered"),
        expect.stringContaining("needs a spec"),
        expect.stringContaining('"cta-band" is not a page-only entry'),
      ]);
      expect(report.violations[2]).toContain("(mater-gallery)");
    });

    it("refuses a uid that isn't a section's, the same new section twice, and an empty page", async () => {
      expect((await run([{ uid: "hero" }])).violations[0]).toContain(
        "portinari-sections.<kebab-case name>",
      );
      const twice = await run([
        { uid: "portinari-sections.faq", source: "new", spec: "x" },
        { uid: "portinari-sections.faq", source: "new", spec: "x" },
      ]);
      expect(twice.violations).toEqual([expect.stringContaining("built 2 times")]);
      expect((await run([])).passed).toBe(false);
    });

    it("lets an unclear plan through: no page is built", async () => {
      expect(
        (await sectionsResolvable.run({ verdict: "unclear", sections: [] }, ctx())).passed,
      ).toBe(true);
    });
  });
});

describe("sectionsWired", () => {
  const quote = { uid: "portinari-sections.quote", source: "new" };

  it("passes a section registered, with its Strapi component, doc, demo and catalog demo", async () => {
    put(sectionComponentPath(quote.uid), "{}");
    put(`${PORTINARI_DIR}/sections/quote.md`, "# Quote\n");
    put(`${PORTINARI_DIR}/sections/quote.demo.tsx`, "export default () => null;\n");
    put(CATALOG_DEMOS, "export const DEMOS = {\n  quote: () => import('./x'),\n};\n");
    const report = await sectionsWired([quote]).run({}, ctx());
    expect(report.violations).toEqual([]);
  });

  it("names every piece a section lacks", async () => {
    const report = await sectionsWired([{ uid: "portinari-sections.faq", source: "new" }]).run(
      {},
      ctx(),
    );
    expect(report.violations).toEqual([
      expect.stringContaining(`no entry in ${SECTION_REGISTRY}`),
      expect.stringContaining("strapi/src/components/portinari-sections/faq.json does not exist"),
      expect.stringContaining("no faq.md"),
      expect.stringContaining("no faq.demo.tsx"),
      expect.stringContaining("has no 'faq' entry"),
    ]);
  });

  it("an adopted section must leave the catalog's page-only list", async () => {
    put(
      CATALOG,
      "export const CATALOG = [\n  {\n    slug: 'mater-quote',\n    file: 'app/(portinari)/mater/_sections/quote.tsx',\n    pageOnly: true,\n  },\n];\n",
    );
    const report = await sectionsWired([
      { uid: "portinari-sections.cta-band", source: "adopt", adopt_from: "mater-quote" },
    ]).run({}, ctx());
    expect(report.violations.at(-1)).toContain("still lists mater-quote as pageOnly");
  });
});

describe("landingAnatomy", () => {
  const rules = DesignGuideRules.parse({
    landing: { opens_with: "hero", closes_with: "cta-band", min_sections: 3 },
  });
  const page = (...uids: string[]) => ({
    verdict: "build",
    sections: uids.map((uid) => ({ uid })),
  });

  it("passes a page that opens and closes as the guide says, with enough sections", async () => {
    const report = await landingAnatomy(rules).run(
      page(
        "portinari-sections.hero",
        "portinari-sections.manifesto",
        "portinari-sections.cta-band",
      ),
      ctx(),
    );
    expect(report.violations).toEqual([]);
  });

  it("an adopted section counts by what it is adopted from", async () => {
    const plan = {
      verdict: "build",
      sections: [
        { uid: "portinari-sections.opening", source: "adopt", adopt_from: "lancamentos-hero" },
        { uid: "portinari-sections.manifesto" },
        { uid: "portinari-sections.cta-band" },
      ],
    };
    expect((await landingAnatomy(rules).run(plan, ctx())).passed).toBe(true);
  });

  it("names each rule a page breaks", async () => {
    const report = await landingAnatomy(rules).run(
      page("portinari-sections.manifesto", "portinari-sections.stats-band"),
      ctx(),
    );
    expect(report.violations).toEqual([
      expect.stringContaining(
        "opens a landing with a hero; this page opens with portinari-sections.manifesto",
      ),
      expect.stringContaining("closes a landing with a cta-band"),
      expect.stringContaining("2 section(s); the design guide asks for at least 3"),
    ]);
  });

  it("a guide without an anatomy, and an unclear plan, pass", async () => {
    const none = DesignGuideRules.parse({});
    expect((await landingAnatomy(none).run(page("portinari-sections.quote"), ctx())).passed).toBe(
      true,
    );
    expect((await landingAnatomy(rules).run({ verdict: "unclear" }, ctx())).passed).toBe(true);
  });
});

describe("carouselRule", () => {
  const rules = DesignGuideRules.parse({ carousel: "swiper-carousel" });
  const plan = (section: Record<string, unknown>) => ({
    verdict: "build",
    sections: [{ uid: "portinari-sections.ambients", ...section }],
  });

  it("passes a carousel built on the guide's carousel, and a page with none", async () => {
    const ok = plan({
      art_direction: "a carousel of rooms",
      uses: ["swiper-carousel", "ambient-card"],
    });
    expect((await carouselRule(rules).run(ok, ctx())).passed).toBe(true);
    expect((await carouselRule(rules).run(plan({ content: "three pillars" }), ctx())).passed).toBe(
      true,
    );
  });

  it("a section that talks of a carousel, slider or carrossel must use the guide's", async () => {
    for (const text of ["um carrossel de ambientes", "a slider of products", "slideshow"]) {
      const report = await carouselRule(rules).run(
        plan({ content: text, uses: ["ambient-card"] }),
        ctx(),
      );
      expect(report.violations[0]).toContain("the design guide's carousel is swiper-carousel");
    }
  });

  it("the older carousel is refused, even beside the guide's", async () => {
    const report = await carouselRule(rules).run(
      plan({ uses: ["carousel", "swiper-carousel"] }),
      ctx(),
    );
    expect(report.violations[0]).toContain("instead of carousel");
  });

  describe("on a component plan", () => {
    const component = (extra: Record<string, unknown> = {}) => ({
      verdict: "build",
      kind: "section",
      component: "ambients",
      summary: "a section",
      reuse: [],
      ...extra,
    });
    const run = (envelope: Record<string, unknown>) =>
      carouselRule(rules, componentAsSection).run(envelope, ctx());

    it("a component with a carousel must be built on the guide's", async () => {
      const bad = await run(component({ spec: "a carousel of rooms" }));
      expect(bad.violations[0]).toContain("the design guide's carousel is swiper-carousel");
      const ok = await run(
        component({
          spec: "a carousel of rooms",
          reuse: [{ component: "swiper-carousel", used: true }],
        }),
      );
      expect(ok.violations).toEqual([]);
    });

    it("a swiper-carousel being built, or the older carousel being adopted, is not held to it", async () => {
      expect(
        (await run(component({ component: "swiper-carousel", spec: "a swiper carousel" }))).passed,
      ).toBe(true);
      expect(
        (
          await run(
            component({
              kind: "primitive",
              component: "carousel",
              spec: "the scroll-snap carousel",
            }),
          )
        ).passed,
      ).toBe(true);
    });

    it("a component without a carousel passes, and so does an unclear plan", async () => {
      expect((await run(component({ spec: "three pillars" }))).passed).toBe(true);
      expect((await run({ verdict: "unclear", component: "" })).passed).toBe(true);
    });
  });

  it("a guide that names no carousel sets no rule", async () => {
    const none = DesignGuideRules.parse({});
    expect((await carouselRule(none).run(plan({ uses: ["carousel"] }), ctx())).passed).toBe(true);
  });
});

describe("landingTarget", () => {
  const build = { verdict: "build", slug: "verao", title: "Verão" };

  it("passes a free slug with a title", async () => {
    expect((await landingTarget.run(build, ctx())).passed).toBe(true);
  });

  it("fails a build with no slug or title, and an unclear plan with no question", async () => {
    const empty = await landingTarget.run({ verdict: "build", slug: "", title: "" }, ctx());
    expect(empty.violations).toEqual([
      expect.stringContaining("needs a kebab-case slug"),
      expect.stringContaining("needs a title"),
    ]);
    expect((await landingTarget.run({ verdict: "unclear" }, ctx())).violations).toEqual([
      expect.stringContaining("`question` is empty"),
    ]);
    expect(
      (await landingTarget.run({ verdict: "unclear", question: "Which page?" }, ctx())).passed,
    ).toBe(true);
  });

  it("fails a slug another single type or route already has, pointing at replaces for a route", async () => {
    put("strapi/src/api/verao/content-types/verao/schema.json", "{}");
    put(`${landingDir("verao")}/page.tsx`, "export default function Page() {}\n");
    const report = await landingTarget.run(build, ctx());
    expect(report.violations).toEqual([
      expect.stringContaining("another single type has this slug"),
      expect.stringContaining('set replaces: "verao"'),
    ]);
  });

  it("lets a conversion take over its own static route, and only that", async () => {
    put(`${landingDir("lancamentos")}/page.tsx`, "export default function Page() {}\n");
    const takeover = { ...build, slug: "lancamentos", replaces: "lancamentos" };
    expect((await landingTarget.run(takeover, ctx())).passed).toBe(true);
    const renamed = await landingTarget.run({ ...takeover, slug: "lancamentos-2026" }, ctx());
    expect(renamed.violations).toEqual([
      expect.stringContaining("a conversion keeps the route's slug"),
    ]);
    const nothing = await landingTarget.run({ ...build, slug: "mater", replaces: "mater" }, ctx());
    expect(nothing.violations).toEqual([expect.stringContaining("there is nothing to replace")]);
  });
});

describe("designChecklist", () => {
  const checklist = ["Opens with a hero.", "Every carousel is a SwiperCarousel."];
  const qa = (passed: boolean, design_checks: unknown[]) => ({ passed, design_checks });

  it("passes a report with every item, and sets no check without a checklist", async () => {
    const all = [
      { item: 1, passed: true },
      { item: 2, passed: true },
    ];
    expect((await designChecklist(checklist).run(qa(true, all), ctx())).passed).toBe(true);
    expect((await designChecklist([]).run(qa(true, []), ctx())).passed).toBe(true);
  });

  it("holds the work only to the items it was given", async () => {
    const report = await designChecklist(checklist, [2]).run(
      qa(true, [{ item: 2, passed: true }]),
      ctx(),
    );
    expect(report.violations).toEqual([]);
    // an item outside the subset that fails is not a failure of this work
    const outside = await designChecklist(checklist, [2]).run(
      qa(true, [
        { item: 1, passed: false },
        { item: 2, passed: true },
      ]),
      ctx(),
    );
    expect(outside.violations).toEqual([]);
    const skipped = await designChecklist(checklist, [2]).run(qa(true, []), ctx());
    expect(skipped.violations).toEqual([expect.stringContaining("lacks item(s) 2")]);
  });

  it("refuses a report that skips an item", async () => {
    const report = await designChecklist(checklist).run(
      qa(true, [{ item: 1, passed: true }]),
      ctx(),
    );
    expect(report.violations).toEqual([expect.stringContaining("lacks item(s) 2")]);
  });

  it("refuses a pass over a failed item, and accepts the failure reported as one", async () => {
    const checks = [
      { item: 1, passed: true },
      { item: 2, passed: false, note: "the ambients use the old carousel" },
    ];
    const pass = await designChecklist(checklist).run(qa(true, checks), ctx());
    expect(pass.violations[0]).toContain(
      "#2 (Every carousel is a SwiperCarousel.: the ambients use the old carousel)",
    );
    expect((await designChecklist(checklist).run(qa(false, checks), ctx())).passed).toBe(true);
  });
});

describe("missingDescribed", () => {
  it("passes a plan with nothing missing, or every item described", async () => {
    expect((await missingDescribed.run({ missing_components: [] }, ctx())).passed).toBe(true);
    const item = {
      name: "mood-room-photos",
      purpose: "two more room photos",
      placement: "ambients-carousel slides[].image",
      evidence: "the guide's imagery rule",
    };
    expect((await missingDescribed.run({ missing_components: [item] }, ctx())).passed).toBe(true);
  });

  it("refuses an item that is only a name", async () => {
    const report = await missingDescribed.run(
      {
        missing_components: [
          { name: "mood-room-photos", purpose: "", placement: "", evidence: " " },
        ],
      },
      ctx(),
    );
    expect(report.violations).toEqual([
      expect.stringContaining("has no purpose, placement, evidence"),
    ]);
  });
});
