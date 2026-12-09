import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Missing } from "./data-types.ts";
import type { DesignGuideRules } from "./design-guide.ts";
import { type Gate, GateReport } from "./gates.ts";

/**
 * Gates for the design-system ADWs (ds_component, ds_landing). They check the layout the target
 * repo's `.factory/playbooks/` describe (launchpad's Portinari design system):
 *
 *   next/components/portinari/            components, each documented one with <slug>.md and
 *                                          <slug>.demo.tsx beside it
 *   next/components/portinari/sections/registry.tsx   the Strapi section uids pages can render
 *   next/components/portinari/catalog-demos.ts        the documented components' demos
 *   next/app/(portinari)/<slug>/            a landing page's route
 *
 * Like every gate, they verify claims against the repo; judging the work stays the reviewer's.
 */

export const PORTINARI_DIR = "next/components/portinari";
export const SECTION_REGISTRY = `${PORTINARI_DIR}/sections/registry.tsx`;
export const CATALOG_DEMOS = `${PORTINARI_DIR}/catalog-demos.ts`;
export const MISSING_COMPONENTS_FILE = "MISSING-COMPONENTS.md";

export function landingDir(slug: string): string {
  return `next/app/(portinari)/${slug}`;
}

function read(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** Every file under `dir` whose name is `name`, as paths relative to `root`. */
function findFiles(root: string, dir: string, name: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.name === name) out.push(path);
    }
  };
  walk(dir);
  return out;
}

/** The section uids the registry maps (`'portinari-sections.cta-band': {`). */
export function registeredSections(workspace: string): string[] {
  const text = read(join(workspace, SECTION_REGISTRY));
  return [...text.matchAll(/['"](portinari-sections\.[a-z0-9-]+)['"]\s*:/g)].map((m) => m[1] ?? "");
}

/** A plan that creates a component must say which existing ones it considered first. */
export const reuseConsidered: Gate = {
  name: "reuse_considered",
  run(envelope) {
    const report = new GateReport();
    const reuse = Array.isArray(envelope.reuse) ? envelope.reuse : [];
    if (envelope.mode !== "create") {
      return report.check("mode", true, `${String(envelope.mode)}: nothing new is created`);
    }
    return report.check(
      "reuse",
      reuse.length > 0,
      reuse.length > 0
        ? `${reuse.length} existing component(s) considered`
        : "mode is create but `reuse` names no existing component that was considered -- read the catalog and say why none of them is enough",
    );
  },
};

const COMPONENT_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A component plan that builds names a component it may build: a kebab-case slug the catalog
 * doesn't have yet (create), a page-only entry to adopt (`adopt_from`), or an existing one that
 * only lacks its doc, Strapi component and registry entry (adopt without `adopt_from`). A
 * section also names its own `portinari-sections.<slug>` uid. A plan that is `unclear` must say
 * what to ask.
 */
export const componentTarget: Gate = {
  name: "component_target",
  run(envelope, ctx) {
    const report = new GateReport();
    if (!builds(envelope)) {
      const question = String(envelope.question ?? "").trim();
      return report.check(
        "question",
        question.length > 0,
        question
          ? "asks one question"
          : "the verdict is unclear but `question` is empty: set it to the one thing the requester must say",
      );
    }
    const slug = String(envelope.component ?? "");
    const valid = COMPONENT_SLUG_RE.test(slug);
    report.check(
      "component",
      valid,
      valid ? slug : "`component` is the kebab-case catalog slug of the component to build",
    );
    if (!valid) return report;
    const items = catalogItems(ctx.workspace);
    const entry = items.find((item) => item.slug === slug);
    const mode = String(envelope.mode ?? "create");
    const from = String(envelope.adopt_from ?? "");
    const uid = `portinari-sections.${slug}`;
    const registered = new Set(registeredSections(ctx.workspace));
    if (mode === "create" || from) {
      report.check(
        "slug",
        !entry,
        entry
          ? `${slug} is already in ${CATALOG}: ${mode === "create" ? "mode adopt, or another name" : "name the adopted section differently"}`
          : "free",
      );
      if (envelope.kind === "section") {
        report.check(
          "uid",
          !registered.has(uid),
          registered.has(uid) ? `${uid} is already registered` : "free",
        );
      }
    }
    if (mode === "adopt") {
      if (from) {
        const source = items.find((item) => item.slug === from);
        const pageOnly = items.filter((item) => item.pageOnly).map((item) => item.slug);
        report.check(
          "adopt_from",
          source?.pageOnly === true,
          source?.pageOnly
            ? `adopts next/${source.file}`
            : `"${from}" is not a page-only entry in ${CATALOG}: adopt one that is (${pageOnly.join(", ") || "there are none"}), or leave adopt_from empty for a component that exists`,
        );
      } else {
        report.check(
          "adopt",
          entry !== undefined && !entry.pageOnly,
          entry && !entry.pageOnly
            ? `adopts ${entry.file}`
            : entry
              ? `${slug} is page-only: set adopt_from to ${slug} and name the section it becomes`
              : `${slug} is not in ${CATALOG}: there is nothing to adopt, use mode create`,
        );
      }
    }
    if (envelope.kind === "section") {
      const uids = Array.isArray(envelope.strapi_uids) ? envelope.strapi_uids : [];
      report.check(
        "strapi_uids",
        uids.includes(uid),
        uids.includes(uid) ? uid : `a section lists its Strapi component in strapi_uids: ${uid}`,
      );
    }
    return report;
  },
};

/** The component the plan named ships with its doc, its demo and a catalog-demos entry. */
export function componentDocumented(slug: string): Gate {
  return {
    name: `component_documented(${slug})`,
    run(_envelope, ctx) {
      const report = new GateReport();
      for (const file of [`${slug}.md`, `${slug}.demo.tsx`]) {
        const found = findFiles(ctx.workspace, PORTINARI_DIR, file);
        report.check(
          file,
          found.length > 0,
          found.length > 0 ? found.join(", ") : `no ${file} under ${PORTINARI_DIR}/`,
        );
      }
      const demos = read(join(ctx.workspace, CATALOG_DEMOS));
      // Quoted ('cta-band') or not (manifesto): Prettier drops quotes a key doesn't need
      const listed = new RegExp(`^\\s*(['"]?)${slug}\\1\\s*:`, "m").test(demos);
      report.check(
        CATALOG_DEMOS,
        listed,
        listed ? `lists ${slug}` : `has no '${slug}' entry, so /design-system/${slug} is a 404`,
      );
      return report;
    },
  };
}

export const CATALOG = `${PORTINARI_DIR}/catalog.ts`;

export interface CatalogItem {
  slug: string;
  /** from next/, e.g. app/(portinari)/lancamentos/_sections/hero.tsx */
  file: string;
  strapi?: string;
  pageOnly: boolean;
}

/**
 * The design system's catalog (`catalog.ts`), read as text: each `{ slug: ..., file: ...,
 * pageOnly: true }` entry, with the file's `${CONST}` prefixes resolved from the file's own
 * `const X = '...'` lines.
 */
export function catalogItems(workspace: string): CatalogItem[] {
  const text = read(join(workspace, CATALOG));
  const consts = new Map(
    [...text.matchAll(/^const\s+([A-Z_]+)\s*=\s*['"`]([^'"`]*)['"`]\s*;/gm)].map((m) => [
      m[1] ?? "",
      m[2] ?? "",
    ]),
  );
  const items: CatalogItem[] = [];
  for (const block of text.split(/\{\s*\n\s*slug:/).slice(1)) {
    const entry = `slug:${block.split(/\n\s{2}\},?\s*\n/)[0] ?? ""}`;
    const slug = /slug:\s*['"]([^'"]+)['"]/.exec(entry)?.[1];
    const file = /file:\s*['"`]([^'"`]+)['"`]/.exec(entry)?.[1];
    if (!slug || !file) continue;
    items.push({
      slug,
      file: file.replace(/\$\{([A-Z_]+)\}/g, (_, name: string) => consts.get(name) ?? ""),
      strapi: /strapi:\s*['"]([^'"]+)['"]/.exec(entry)?.[1],
      pageOnly: /pageOnly:\s*true/.test(entry),
    });
  }
  return items;
}

const SECTION_UID_RE = /^portinari-sections\.[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface PlannedSection {
  uid?: string;
  source?: string;
  adopt_from?: string;
  pattern?: string;
  purpose?: string;
  content?: string;
  spec?: string;
  art_direction?: string;
  uses?: string[];
}

const plannedSections = (envelope: Record<string, unknown>): PlannedSection[] =>
  Array.isArray(envelope.sections) ? (envelope.sections as PlannedSection[]) : [];

/**
 * A component plan as the one section the carousel rule reads: its text, and what it is built
 * from (`reuse` entries it used). A primitive has no section uid, so its slug stands for it.
 */
export function componentAsSection(envelope: Record<string, unknown>): PlannedSection[] {
  const slug = String(envelope.component ?? "");
  if (!slug) return [];
  const reuse = Array.isArray(envelope.reuse) ? (envelope.reuse as Record<string, unknown>[]) : [];
  return [
    {
      uid: envelope.kind === "section" ? `portinari-sections.${slug}` : slug,
      purpose: String(envelope.summary ?? ""),
      spec: String(envelope.spec ?? ""),
      art_direction: String(envelope.art_direction ?? ""),
      uses: reuse.filter((r) => r.used === true).map((r) => String(r.component ?? "")),
    },
  ];
}

const builds = (envelope: Record<string, unknown>) =>
  String(envelope.verdict ?? "build") === "build";

/**
 * Every section of a landing plan can be on the page by the end of the run: a registered one the
 * registry renders, a page-only one the run adopts, or a new one it builds. The last two need a
 * spec the builder can work from, and a uid nothing else has.
 */
export const sectionsResolvable: Gate = {
  name: "sections_resolvable",
  run(envelope, ctx) {
    const report = new GateReport();
    if (!builds(envelope)) {
      return report.check("verdict", true, `${String(envelope.verdict)}: no page is built`);
    }
    const registered = new Set(registeredSections(ctx.workspace));
    const pageOnly = new Map(
      catalogItems(ctx.workspace)
        .filter((item) => item.pageOnly)
        .map((item) => [item.slug, item]),
    );
    const sections = plannedSections(envelope);
    report.check(
      "sections",
      sections.length > 0,
      sections.length > 0 ? `${sections.length} section(s)` : "the page has no section",
    );
    const created = new Map<string, number>();
    sections.forEach((section, i) => {
      const uid = section.uid ?? "";
      const source = section.source ?? "registered";
      const at = `#${i + 1} ${uid || "(no uid)"}`;
      if (!SECTION_UID_RE.test(uid)) {
        report.check(at, false, "a section's uid is portinari-sections.<kebab-case name>");
        return;
      }
      if (source === "registered") {
        report.check(
          at,
          registered.has(uid),
          registered.has(uid)
            ? "registered"
            : `not in ${SECTION_REGISTRY}: mark it adopt (from a page-only section) or new, with a spec`,
        );
        return;
      }
      created.set(uid, (created.get(uid) ?? 0) + 1);
      report.check(
        `${at} uid`,
        !registered.has(uid),
        registered.has(uid)
          ? `${source}, but ${uid} is already registered: use it as registered, or name the new one differently`
          : "free",
      );
      const spec = String(section.spec ?? "").trim();
      report.check(
        `${at} spec`,
        spec.length > 0,
        spec
          ? `${spec.length} chars`
          : `a ${source} section needs a spec: props, Strapi fields, the primitives it is built from, layout`,
      );
      if (source === "adopt") {
        const from = section.adopt_from ?? "";
        report.check(
          `${at} adopt_from`,
          pageOnly.has(from),
          pageOnly.has(from)
            ? `adopts next/${pageOnly.get(from)?.file}`
            : `"${from}" is not a page-only entry in ${CATALOG}: adopt one that is (${[...pageOnly.keys()].join(", ") || "there are none"}), or mark it new`,
        );
      }
    });
    for (const [uid, count] of created) {
      if (count > 1) report.check(uid, false, `adopted or built ${count} times: plan it once`);
    }
    return report;
  },
};

/** Where a section's Strapi component lives: `strapi/src/components/portinari-sections/<name>.json`. */
export function sectionComponentPath(uid: string): string {
  return `strapi/src/components/portinari-sections/${uid.replace(/^portinari-sections\./, "")}.json`;
}

/** The section a landing run adopts or builds, as the gate needs it. */
export interface SectionToBuild {
  uid: string;
  source: string;
  adopt_from?: string;
}

/**
 * The sections a landing run adopted or built are wired like any registered section: a registry
 * entry, a Strapi component, a doc, a demo and a catalog-demos entry; an adopted one has left
 * the catalog's page-only list. What they look like is the reviewer's to judge.
 */
export function sectionsWired(sections: SectionToBuild[]): Gate {
  return {
    name: "sections_wired",
    async run(envelope, ctx) {
      const report = new GateReport();
      const registered = new Set(registeredSections(ctx.workspace));
      const stillPageOnly = new Set(
        catalogItems(ctx.workspace)
          .filter((item) => item.pageOnly)
          .map((item) => item.slug),
      );
      for (const section of sections) {
        const name = section.uid.replace(/^portinari-sections\./, "");
        report.check(
          `${section.uid} registry`,
          registered.has(section.uid),
          registered.has(section.uid) ? "registered" : `no entry in ${SECTION_REGISTRY}`,
        );
        const json = sectionComponentPath(section.uid);
        const hasJson = existsSync(join(ctx.workspace, json));
        report.check(`${section.uid} strapi`, hasJson, hasJson ? json : `${json} does not exist`);
        const documented = await componentDocumented(name).run(envelope, ctx);
        for (const check of documented.checks) {
          report.check(`${section.uid} ${check.item}`, check.ok, check.note);
        }
        if (section.source === "adopt" && section.adopt_from) {
          const left = !stillPageOnly.has(section.adopt_from);
          report.check(
            `${section.uid} catalog`,
            left,
            left
              ? `${section.adopt_from} adopted`
              : `${CATALOG} still lists ${section.adopt_from} as pageOnly: replace that entry with the registered section's`,
          );
        }
      }
      if (sections.length === 0) report.check("sections", true, "none to build");
      return report;
    },
  };
}

/** The kind a section is (`hero`): its uid's name, or the page-only slug it is adopted from. */
function sectionMatches(section: PlannedSection, kind: string): boolean {
  const names = [
    (section.uid ?? "").replace(/^portinari-sections\./, ""),
    section.adopt_from ?? "",
  ].filter(Boolean);
  return names.some((name) => name === kind || name.endsWith(`-${kind}`));
}

/**
 * A landing keeps the anatomy its design guide sets: the section it opens with, the one it
 * closes with, and how many it has at least. A guide without those rules sets none.
 */
export function landingAnatomy(rules: DesignGuideRules): Gate {
  return {
    name: "landing_anatomy",
    run(envelope) {
      const report = new GateReport();
      if (!builds(envelope)) return report.check("verdict", true, "no page is built");
      const sections = plannedSections(envelope);
      const { opens_with, closes_with, min_sections } = rules.landing;
      if (opens_with) {
        const first = sections[0];
        report.check(
          "opens_with",
          first !== undefined && sectionMatches(first, opens_with),
          `the design guide opens a landing with a ${opens_with}; this page opens with ${first?.uid ?? "nothing"}`,
        );
      }
      if (closes_with) {
        const last = sections.at(-1);
        report.check(
          "closes_with",
          last !== undefined && sectionMatches(last, closes_with),
          `the design guide closes a landing with a ${closes_with}; this page closes with ${last?.uid ?? "nothing"}`,
        );
      }
      if (min_sections) {
        report.check(
          "min_sections",
          sections.length >= min_sections,
          `${sections.length} section(s); the design guide asks for at least ${min_sections}`,
        );
      }
      if (report.checks.length === 0) report.check("rules", true, "the guide sets no anatomy");
      return report;
    },
  };
}

const CAROUSEL_RE = /\b(carousel|carrossel|slider|slideshow|swiper)\b/i;
/** The older scroll-snap primitive the guide's carousel replaces in new work */
const LEGACY_CAROUSEL = "carousel";

/**
 * Every carousel a landing plans is the one its design guide names: a section that talks of a
 * carousel, slider or slideshow lists it in `uses`, and none uses the older one instead.
 */
export function carouselRule(
  rules: DesignGuideRules,
  sectionsOf: (envelope: Record<string, unknown>) => PlannedSection[] = plannedSections,
): Gate {
  return {
    name: "carousel_rule",
    run(envelope) {
      const report = new GateReport();
      const carousel = rules.carousel;
      if (!carousel || !builds(envelope)) {
        return report.check(
          "rules",
          true,
          carousel ? "no page is built" : "the guide names no carousel",
        );
      }
      for (const section of sectionsOf(envelope)) {
        // The carousels themselves are what the rule points at: they can't use themselves
        const name = (section.uid ?? "").replace(/^portinari-sections\./, "");
        if (name === carousel || name === LEGACY_CAROUSEL) continue;
        const uses = section.uses ?? [];
        const text = [section.purpose, section.content, section.spec, section.art_direction].join(
          " ",
        );
        const wants = CAROUSEL_RE.test(text) || uses.includes(LEGACY_CAROUSEL);
        if (!wants) continue;
        const ok = uses.includes(carousel) && !uses.includes(LEGACY_CAROUSEL);
        report.check(
          section.uid ?? "(no uid)",
          ok,
          ok
            ? `carousel: ${carousel}`
            : `has a carousel, and the design guide's carousel is ${carousel}: list it in uses${uses.includes(LEGACY_CAROUSEL) ? `, instead of ${LEGACY_CAROUSEL}` : ""}`,
        );
      }
      if (report.checks.length === 0) report.check("carousels", true, "no carousel planned");
      return report;
    },
  };
}

/**
 * A landing plan that builds names a page it may build: a slug and title, a slug no other
 * landing or route has, and, when it `replaces` a static route, that route's own slug.
 */
export const landingTarget: Gate = {
  name: "landing_target",
  run(envelope, ctx) {
    const report = new GateReport();
    const verdict = String(envelope.verdict ?? "build");
    if (verdict === "unclear") {
      const question = String(envelope.question ?? "").trim();
      return report.check(
        "question",
        question.length > 0,
        question
          ? "asks the requester one question"
          : "verdict is unclear but `question` is empty: ask what would make the request plannable",
      );
    }
    if (verdict !== "build") return report.check("verdict", true, verdict);
    const slug = String(envelope.slug ?? "");
    const replaces = String(envelope.replaces ?? "");
    report.check("slug", slug.length > 0, slug || "a page to build needs a kebab-case slug");
    report.check(
      "title",
      String(envelope.title ?? "").length > 0,
      envelope.title ? String(envelope.title) : "a page to build needs a title",
    );
    if (!slug) return report;
    const api = `strapi/src/api/${slug}`;
    const apiTaken = existsSync(join(ctx.workspace, api));
    report.check(
      api,
      !apiTaken,
      apiTaken ? "already exists: another single type has this slug" : "free",
    );
    const route = landingDir(slug);
    const routeTaken = existsSync(join(ctx.workspace, route));
    if (replaces) {
      report.check(
        "replaces",
        replaces === slug && routeTaken,
        replaces !== slug
          ? `replaces "${replaces}" but the slug is "${slug}": a conversion keeps the route's slug`
          : routeTaken
            ? `takes over the static ${route}`
            : `${route} does not exist: there is nothing to replace`,
      );
    } else {
      report.check(
        route,
        !routeTaken,
        routeTaken
          ? `already exists: pick another slug, or set replaces: "${slug}" to convert that page`
          : "free",
      );
    }
    return report;
  },
};

/** The landing's single type, as the playbook lays it out. */
export function landingSchemaPath(slug: string): string {
  return `strapi/src/api/${slug}/content-types/${slug}/schema.json`;
}

export const PORTINARI_ROUTES = "next/lib/portinari/routes.ts";

/** The shared landing page every landing's page.tsx renders. */
export const LANDING_PAGE_MODULE = "@/components/portinari/sections/landing-page";

/**
 * A landing was built as planned: its single type holds a dynamic zone of exactly the planned
 * sections, its route exists, and the proxy lets `/<slug>` through.
 */
export function landingBuilt(slug: string, sections: string[]): Gate {
  return {
    name: `landing_built(${slug})`,
    run(_envelope, ctx) {
      const report = new GateReport();
      const schemaPath = landingSchemaPath(slug);
      let schema: {
        kind?: string;
        options?: { draftAndPublish?: boolean };
        attributes?: Record<string, { type?: string; components?: string[] }>;
      } = {};
      const text = read(join(ctx.workspace, schemaPath));
      try {
        schema = text ? JSON.parse(text) : {};
      } catch {
        report.check(schemaPath, false, "is not valid JSON");
        return report;
      }
      report.check(schemaPath, text.length > 0, text ? "exists" : "does not exist");
      if (!text) return report;
      const single = schema.kind === "singleType";
      report.check(
        "kind",
        single,
        single ? "singleType" : `${String(schema.kind)}, not singleType`,
      );
      report.check(
        "draftAndPublish",
        schema.options?.draftAndPublish === true,
        schema.options?.draftAndPublish === true ? "on" : "off: the draft could not stay a draft",
      );
      const zone = schema.attributes?.dynamic_zone;
      const allowed = new Set(zone?.type === "dynamiczone" ? (zone.components ?? []) : []);
      report.check(
        "dynamic_zone",
        zone?.type === "dynamiczone",
        zone ? `type ${String(zone.type)}` : "no dynamic_zone attribute",
      );
      for (const uid of sections) {
        report.check(
          uid,
          allowed.has(uid),
          allowed.has(uid) ? "allowed in the zone" : "planned, but not in the dynamic_zone",
        );
      }
      const page = `${landingDir(slug)}/page.tsx`;
      const pageText = read(join(ctx.workspace, page));
      report.check(page, pageText.length > 0, pageText ? "exists" : "does not exist");
      if (pageText) {
        // The page's whole shape (chrome, h1, zone) lives in LandingPage: a page that rebuilds
        // it drifts from every other landing
        const shared = /<LandingPage\b/.test(pageText);
        report.check(
          "LandingPage",
          shared,
          shared
            ? "renders the shared LandingPage"
            : `does not render <LandingPage> from ${LANDING_PAGE_MODULE}: copy the playbook's page.tsx exactly`,
        );
        const blocking = /export\s+const\s+instant\s*=\s*false\b/.test(pageText);
        report.check(
          "instant",
          blocking,
          blocking
            ? "instant = false"
            : "no `export const instant = false`: Next.js logs an uncached-data error on every request",
        );
      }
      const routes = read(join(ctx.workspace, PORTINARI_ROUTES));
      const listed = new RegExp(`['"]${slug}['"]`).test(routes);
      report.check(
        PORTINARI_ROUTES,
        listed,
        listed ? `lists '${slug}'` : `no '${slug}' in PORTINARI_PATHS: the proxy redirects it`,
      );
      return report;
    },
  };
}

/** The content step wrote this landing's single type, not another one. */
export function contentFor(slug: string): Gate {
  return {
    name: `content_for(${slug})`,
    run(envelope) {
      const report = new GateReport();
      const written = String(envelope.single_type ?? "");
      return report.check(
        "single_type",
        written === slug,
        written === slug ? slug : `"${written}" written, but the page is "${slug}"`,
      );
    },
  };
}

/**
 * Every missing item says what it is, where it goes and what asked for it: the file it lands in is
 * read by whoever supplies the image or figure, without the plan.
 */
export const missingDescribed: Gate = {
  name: "missing_described",
  run(envelope) {
    const report = new GateReport();
    const missing = (envelope as { missing_components?: Missing[] }).missing_components ?? [];
    for (const m of missing) {
      const empty = (["purpose", "placement", "evidence"] as const).filter(
        (key) => (m[key] ?? "").trim() === "",
      );
      report.check(
        m.name,
        empty.length === 0,
        empty.length === 0 ? "described" : `has no ${empty.join(", ")}`,
      );
    }
    return report;
  },
};

/** The landing's MISSING-COMPONENTS.md exists and names every missing component. */
export function missingDocumented(slug: string, missing: { name: string }[]): Gate {
  const path = `${landingDir(slug)}/${MISSING_COMPONENTS_FILE}`;
  return {
    name: "missing_documented",
    run(_envelope, ctx) {
      const report = new GateReport();
      const text = read(join(ctx.workspace, path));
      report.check(path, text.length > 0, text ? "exists" : "does not exist");
      for (const { name } of missing) {
        const named = text.toLowerCase().includes(name.toLowerCase());
        report.check(name, named, named ? "documented" : `not named in ${path}`);
      }
      return report;
    },
  };
}

/** The content step wrote a draft and published nothing. */
export const draftOnly: Gate = {
  name: "draft_only",
  run(envelope) {
    const report = new GateReport();
    const draft = envelope.content_status === "draft";
    report.check(
      "content_status",
      draft,
      draft
        ? "draft"
        : `"${String(envelope.content_status)}": the content step must never publish -- unpublish it (unpublish_<slug>) and report draft`,
    );
    const id = typeof envelope.document_id === "string" ? envelope.document_id : "";
    report.check("document_id", id.length > 0, id || "no document_id reported");
    return report;
  },
};

interface QaProblem {
  problem?: string;
  severity?: string;
}

/** A QA verdict agrees with its problems, and its screenshots exist. */
export const qaConsistent: Gate = {
  name: "qa_consistent",
  run(envelope, ctx) {
    const report = new GateReport();
    const passed = envelope.passed === true;
    const problems = Array.isArray(envelope.problems) ? (envelope.problems as QaProblem[]) : [];
    const blocking = problems.filter((p) => (p.severity ?? "blocking") === "blocking");
    report.check(
      "passed vs problems",
      passed ? blocking.length === 0 : blocking.length > 0,
      passed
        ? blocking.length === 0
          ? "no blocking problem"
          : `${blocking.length} blocking problem(s) while passed=true`
        : blocking.length > 0
          ? `${blocking.length} blocking problem(s)`
          : "passed=false but no blocking problem was given",
    );
    const urls = Array.isArray(envelope.checked_urls) ? envelope.checked_urls : [];
    report.check("checked_urls", urls.length > 0, `${urls.length} URL(s) opened`);
    const shots = Array.isArray(envelope.screenshots) ? (envelope.screenshots as string[]) : [];
    for (const shot of shots) {
      const path = shot.startsWith("/") ? shot : join(ctx.workspace, shot);
      report.check(shot, existsSync(path), existsSync(path) ? "exists" : "screenshot not found");
    }
    return report;
  },
};

interface DesignCheck {
  item?: number;
  passed?: boolean;
  note?: string;
}

/**
 * QA holds the page to the design guide's checklist: it reports every item, by number, and can't
 * pass a page that fails one. A failed item is a blocking problem like any other, so the fix
 * round takes it. A guide without a checklist sets no check.
 */
export function designChecklist(checklist: string[], items?: number[]): Gate {
  return {
    name: "design_checklist",
    run(envelope) {
      const report = new GateReport();
      if (checklist.length === 0) return report.check("checklist", true, "the guide has none");
      const checks = Array.isArray(envelope.design_checks)
        ? (envelope.design_checks as DesignCheck[])
        : [];
      const byItem = new Map(checks.map((c) => [c.item, c]));
      // Every item, unless the workflow holds its work to a subset of them
      const required = checklist
        .map((_, i) => i + 1)
        .filter((n) => items === undefined || items.includes(n));
      const unreported = required.filter((n) => byItem.get(n)?.passed === undefined);
      report.check(
        "reported",
        unreported.length === 0,
        unreported.length === 0
          ? `all ${required.length} items`
          : `design_checks lacks item(s) ${unreported.join(", ")} of the design guide's checklist: report every item you were given by its number, passed or not`,
      );
      const failed = required
        .map((n) => ({ n, text: checklist[n - 1] ?? "", check: byItem.get(n) }))
        .filter(({ check }) => check?.passed === false);
      if (envelope.passed === true) {
        report.check(
          "passed vs design_checks",
          failed.length === 0,
          failed.length === 0
            ? "every item passes"
            : `passed=true while the work fails ${failed
                .map(
                  ({ n, text, check }) =>
                    `#${n} (${text.slice(0, 80)}${check?.note ? `: ${check.note}` : ""})`,
                )
                .join("; ")}: a failed item is a blocking problem`,
        );
      }
      return report;
    },
  };
}

/** Where the ds_qa roster's Playwright MCP writes its console logs (`--output-dir`). */
export const PLAYWRIGHT_OUTPUT = ".factory/runtime/playwright";

/**
 * Console errors that are Next.js dev noise on every not-found page (an unpublished draft's
 * published view is one), never the page's own: React warns about the layout's inline motion
 * bootstrap when it re-renders client-side, and the dev performance track trips over a
 * negative timestamp.
 */
const BENIGN_DEV_ERRORS = [
  /Encountered a script tag while rendering React component/,
  /Failed to execute 'measure' on 'Performance'.*negative time stamp/,
];

const LOG_NAME = /^console-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.log$/;
// `[  1338ms] [ERROR] text`; an uncaught page error has no level: `[  1239ms] TypeError: ...`
const LOG_LINE = /^\[\s*(\d+)ms\] (?:\[([A-Z]+)\] )?(.*)$/;
const NOT_FOUND =
  /^Failed to load resource: the server responded with a status of 404 .*@ (\S+?)(?::\d+)?$/;

export interface ConsoleError {
  /** the log file, relative to the workspace */
  file: string;
  /** when the browser logged it, epoch ms */
  at: number;
  text: string;
}

/**
 * The console errors the browser logged since `since`, read from the Playwright MCP's
 * `console-<start time>.log` files: each line's offset from the file's start gives its time, so
 * a log that spans several phases only counts this one's. A 404 for a URL in `allow404` (an
 * unpublished draft's published view) and Next's dev noise on not-found pages are left out.
 */
export function consoleErrors(
  workspace: string,
  opts: { since: number; allow404?: string[]; dir?: string },
): ConsoleError[] {
  const dir = opts.dir ?? PLAYWRIGHT_OUTPUT;
  const allowed = new Set((opts.allow404 ?? []).map((url) => url.replace(/\/$/, "")));
  let names: string[];
  try {
    names = readdirSync(join(workspace, dir));
  } catch {
    return [];
  }
  const out: ConsoleError[] = [];
  for (const name of names.sort()) {
    const m = LOG_NAME.exec(name);
    if (!m) continue;
    const start = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
    for (const line of read(join(workspace, dir, name)).split("\n")) {
      const l = LOG_LINE.exec(line);
      if (!l) continue;
      const at = start + Number(l[1]);
      const level = l[2];
      const text = l[3] ?? "";
      if (at < opts.since) continue;
      if (level !== undefined && level !== "ERROR") continue;
      const notFound = NOT_FOUND.exec(text);
      if (notFound && allowed.has((notFound[1] ?? "").replace(/\/$/, ""))) continue;
      if (BENIGN_DEV_ERRORS.some((re) => re.test(text))) continue;
      out.push({ file: `${dir}/${name}`, at, text });
    }
  }
  return out;
}

/**
 * QA can't pass a page whose browser console logged an error during its check: the error is a
 * blocking problem, whatever the page looks like. Built when the QA phase starts, so only that
 * phase's logs count.
 */
export function consoleClean(opts: { since: number; allow404?: string[]; dir?: string }): Gate {
  return {
    name: "console_clean",
    run(envelope, ctx) {
      const report = new GateReport();
      const errors = consoleErrors(ctx.workspace, opts);
      const passed = envelope.passed === true;
      const sample = errors
        .slice(0, 3)
        .map((e) => e.text.slice(0, 160))
        .join(" | ");
      return report.check(
        "browser console",
        !passed || errors.length === 0,
        errors.length === 0
          ? "no console error"
          : passed
            ? `passed=true, but the browser logged ${errors.length} console error(s) during this check: ${sample}. A console error is a blocking problem: report it in problems with passed=false`
            : `${errors.length} console error(s), reported as failed`,
      );
    },
  };
}
