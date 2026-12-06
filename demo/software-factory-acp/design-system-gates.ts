import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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

/** Every section a landing plan puts on the page is one the registry can render. */
export const sectionsRegistered: Gate = {
  name: "sections_registered",
  run(envelope, ctx) {
    const report = new GateReport();
    const known = new Set(registeredSections(ctx.workspace));
    const sections = Array.isArray(envelope.sections) ? envelope.sections : [];
    report.check(
      "sections",
      sections.length > 0,
      sections.length > 0
        ? `${sections.length} section(s)`
        : "the page has no section: at least one existing section must be on it",
    );
    for (const section of sections as { uid?: string }[]) {
      const uid = section.uid ?? "";
      report.check(
        uid || "(no uid)",
        known.has(uid),
        known.has(uid)
          ? "registered"
          : `not in ${SECTION_REGISTRY} -- use a registered section, or list it in missing_components`,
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
      const hasPage = read(join(ctx.workspace, page)).length > 0;
      report.check(page, hasPage, hasPage ? "exists" : "does not exist");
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
