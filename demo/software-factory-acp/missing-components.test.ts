import { describe, expect, it } from "vitest";
import { MissingComponent } from "./data-types.ts";
import { missingComponentsPath, renderMissingComponents } from "./missing-components.ts";

describe("renderMissingComponents", () => {
  const missing = [
    MissingComponent.parse({
      name: "pricing-table",
      purpose: "Compare the three plans",
      placement: "after portinari-sections.stats-band",
      evidence: "the second screenshot",
      suggested_props: "plans[]: name, price, features[]",
      suggested_strapi_fields: "repeatable portinari.plan",
      closest_existing: "SpecHighlights: one product's figures, not a comparison",
    }),
    MissingComponent.parse({ name: "faq" }),
  ];

  it("writes one entry per component, in the playbook's format", () => {
    const text = renderMissingComponents("verao", missing);
    expect(text.startsWith("# Missing components: verao\n")).toBe(true);
    expect(text).toContain("## pricing-table\n\n- **Purpose:** Compare the three plans");
    expect(text).toContain("- **Where on the page:** after portinari-sections.stats-band");
    expect(text).toContain(
      "- **Closest existing component, and why it doesn't fit:** SpecHighlights: one product's figures, not a comparison",
    );
    expect(text).toContain('`/ds_component Create a new Portinari section "faq"`');
  });

  it("marks what the plan left empty instead of leaving a blank", () => {
    expect(renderMissingComponents("verao", missing)).toContain("## faq\n\n- **Purpose:** —");
  });

  it("lives beside the landing's route", () => {
    expect(missingComponentsPath("verao")).toBe("next/app/(portinari)/verao/MISSING-COMPONENTS.md");
  });
});
