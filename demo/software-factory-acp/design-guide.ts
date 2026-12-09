import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import type { SssfConfig } from "./config.ts";

/**
 * A project's design guide: the one file that tells the design-system agents how pages in that
 * project look. Every project ships its own (the roster's `design.guide`, `DESIGN/DESIGN.md` by
 * default); the factory stays generic and reads it the same way for each.
 *
 * The file is markdown with a YAML frontmatter. The body is for agents: it reaches the planner in
 * its brief, and every other role is pointed at it. The frontmatter is for gates: the rules a
 * page must keep, in a form code can check.
 *
 * ```markdown
 * ---
 * landing:
 *   opens_with: hero          # the section kind a landing starts with
 *   closes_with: cta-band     # ... and ends with
 *   min_sections: 5
 * carousel: swiper-carousel   # the catalog slug every carousel uses
 * reference_routes: [/lancamentos]   # pages QA holds a new page up against
 * component_checklist: [4, 5, 6]     # the QA checklist items that apply to one component
 * ---
 * # <Project> design guide
 * ...
 * ```
 */
export const DesignGuideRules = z.object({
  landing: z
    .object({
      opens_with: z.string().min(1).optional(),
      closes_with: z.string().min(1).optional(),
      min_sections: z.number().int().positive().optional(),
    })
    .prefault({}),
  carousel: z.string().min(1).optional(),
  reference_routes: z.array(z.string().startsWith("/")).default([]),
  /**
   * The numbers of the QA checklist items a single component is held to; the rest are about
   * whole pages. Absent: every item.
   */
  component_checklist: z.array(z.number().int().positive()).optional(),
});
export type DesignGuideRules = z.infer<typeof DesignGuideRules>;

export interface DesignGuide {
  /** Workspace-relative, as the roster names it */
  path: string;
  /** The whole file, frontmatter included */
  text: string;
  rules: DesignGuideRules;
  /** The "Design QA checklist" items, in order: QA reports each one by its number */
  checklist: string[];
}

/** Why a guide can't be used: the run stops before any agent spends tokens. */
export class DesignGuideError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DesignGuideError";
  }
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** The guide's frontmatter rules; a guide without frontmatter has none. */
export function parseGuideRules(text: string, path = "the design guide"): DesignGuideRules {
  const block = FRONTMATTER_RE.exec(text)?.[1];
  let raw: unknown = {};
  if (block !== undefined) {
    try {
      raw = parseYaml(block) ?? {};
    } catch (error) {
      throw new DesignGuideError(
        `${path}: its frontmatter is not valid YAML (${(error as Error).message})`,
      );
    }
  }
  const parsed = DesignGuideRules.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new DesignGuideError(
      `${path}: its frontmatter doesn't fit the guide contract (${issues})`,
    );
  }
  return parsed.data;
}

/**
 * The workspace's design guide, when its roster names one; undefined when it names none. A guide
 * the roster names but the workspace lacks, or whose frontmatter is broken, is an error: the
 * agents would otherwise design blind.
 */
export function loadDesignGuide(
  cfg: Pick<SssfConfig, "design">,
  workspace: string,
): DesignGuide | undefined {
  const path = cfg.design?.guide;
  if (!path) return undefined;
  const full = join(workspace, path);
  if (!existsSync(full)) {
    throw new DesignGuideError(
      `This roster designs pages from the workspace's design guide, and ${path} doesn't exist. Every project ships its own: a markdown file with the guide's rules as YAML frontmatter (landing.opens_with, landing.closes_with, landing.min_sections, carousel, reference_routes), then its principles, tokens, landing anatomy, section patterns, imagery, motion, carousels, voice and a design QA checklist. Write it, or point the roster's design.guide at it.`,
    );
  }
  const text = readFileSync(full, "utf8");
  return { path, text, rules: parseGuideRules(text, path), checklist: guideChecklist(text) };
}

/**
 * The guide's design QA checklist: the numbered items under its `## Design QA checklist`
 * heading, each joined onto one line. A guide without that section has none.
 */
export function guideChecklist(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+design qa checklist\s*$/i.test(line));
  if (start === -1) return [];
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line)) break;
    const item = /^\d+\.\s+(.*)$/.exec(line);
    if (item) items.push((item[1] ?? "").trim());
    else if (items.length > 0 && /^\s+\S/.test(line)) {
      items[items.length - 1] = `${items.at(-1)} ${line.trim()}`;
    }
  }
  return items;
}

/** What the brief carries after the workspace's own: the whole guide, under one heading. */
export function guideSection(guide: DesignGuide): string {
  return `\n\n## Design guide (\`${guide.path}\`)\n\nThe project's own design guide, the source of truth for how its pages look. Follow it.\n\n${guide.text.trim()}\n`;
}

/**
 * The checklist item numbers QA reports for a workflow: every item for a landing; for a
 * component, the guide's `component_checklist` (or every item when it names none).
 */
export function checklistItems(guide: DesignGuide | undefined, workflow: string): number[] {
  const all = (guide?.checklist ?? []).map((_, i) => i + 1);
  const subset = guide?.rules.component_checklist;
  if (workflow !== "component" || !subset) return all;
  return all.filter((n) => subset.includes(n));
}
