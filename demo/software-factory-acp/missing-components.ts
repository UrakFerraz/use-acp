import type { Missing } from "./data-types.ts";
import { landingDir, MISSING_COMPONENTS_FILE } from "./design-system-gates.ts";

/** Where a landing's missing components are documented: beside its route, tracked by git. */
export function missingComponentsPath(slug: string): string {
  return `${landingDir(slug)}/${MISSING_COMPONENTS_FILE}`;
}

const field = (label: string, value: string) => `- **${label}:** ${value.trim() || "—"}`;

/**
 * The landing playbook's MISSING-COMPONENTS.md, from the plan: one entry per component the page
 * needed and the design system doesn't have, each written to be pasted as a `ds_component`
 * request.
 */
export function renderMissingComponents(slug: string, missing: Missing[]): string {
  const entries = missing.map((m) =>
    [
      `## ${m.name}`,
      "",
      field("Purpose", m.purpose),
      field("Where on the page", m.placement),
      field("What the request showed", m.evidence),
      field("Suggested props", m.suggested_props),
      field("Suggested Strapi fields", m.suggested_strapi_fields),
      field("Closest existing component, and why it doesn't fit", m.closest_existing),
      "",
      "Request it with `/ds_component Create a new Portinari section " +
        `"${m.name}"` +
        "`, followed by this entry.",
    ].join("\n"),
  );
  return [
    `# Missing components: ${slug}`,
    "",
    `The page at \`/${slug}\` was built without these: no section on it stands in for them. ` +
      "Once one exists, add it to the page's single type and its content.",
    "",
    entries.join("\n\n"),
    "",
  ].join("\n");
}
