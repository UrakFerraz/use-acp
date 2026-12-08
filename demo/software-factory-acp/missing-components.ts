import type { Missing } from "./data-types.ts";
import { landingDir, MISSING_COMPONENTS_FILE } from "./design-system-gates.ts";

/** Where a landing's missing components are documented: beside its route, tracked by git. */
export function missingComponentsPath(slug: string): string {
  return `${landingDir(slug)}/${MISSING_COMPONENTS_FILE}`;
}

const field = (label: string, value: string) => `- **${label}:** ${value.trim() || "—"}`;

/**
 * The landing playbook's MISSING-COMPONENTS.md, from the plan: one entry per thing the page needed
 * and no run can make (an image the media library lacks, a figure the request didn't give). A
 * section is never missing: the run adopts or builds it.
 */
export function renderMissingComponents(slug: string, missing: Missing[]): string {
  const entries = missing.map((m) =>
    [
      `## ${m.name}`,
      "",
      field("What it is", m.purpose),
      field("Where on the page", m.placement),
      field("What asked for it", m.evidence),
      field("What the page shows meanwhile", m.closest_existing),
      ...(m.suggested_strapi_fields.trim() === ""
        ? []
        : [field("Strapi fields", m.suggested_strapi_fields)]),
    ].join("\n"),
  );
  return [
    `# Missing components: ${slug}`,
    "",
    `The page at \`/${slug}\` was built without these: they are content no run can make. ` +
      "Upload the image to Strapi's media library or get the figure, then set it in the page's draft and publish.",
    "",
    entries.join("\n\n"),
    "",
  ].join("\n");
}
