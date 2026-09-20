import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { StructuredTool } from "@langchain/core/tools";
import { tool } from "@langchain/core/tools";
import * as z from "zod";

/**
 * The GEO toolkit's own scoring, so the composite never depends on the model doing
 * arithmetic. Weights and ratings come from the geo-audit skill
 * (https://github.com/zubair-trabzada/geo-seo-claude).
 */
export const GEO_WEIGHTS = [
  { key: "citability", name: "AI Citability", weight: 0.25 },
  { key: "brand", name: "Brand Authority", weight: 0.2 },
  { key: "eeat", name: "Content E-E-A-T", weight: 0.2 },
  { key: "technical", name: "Technical GEO", weight: 0.15 },
  { key: "schema", name: "Schema & Structured Data", weight: 0.1 },
  { key: "platform", name: "Platform Optimization", weight: 0.1 },
] as const;

export type GeoCategory = (typeof GEO_WEIGHTS)[number]["key"];
export type GeoScores = Record<GeoCategory, number>;

export interface GeoRow {
  name: string;
  score: number;
  weight: number;
  weighted: number;
}

export interface GeoResult {
  overall: number;
  rating: string;
  rows: GeoRow[];
}

const RATINGS = [
  { min: 90, name: "Excellent" },
  { min: 75, name: "Good" },
  { min: 60, name: "Fair" },
  { min: 40, name: "Poor" },
  { min: 0, name: "Critical" },
] as const;

export function geoRating(score: number): string {
  return RATINGS.find((r) => score >= r.min)?.name ?? "Critical";
}

const round = (value: number) => Math.round(value * 10) / 10;

/** Clamped to 0-100: a subagent that reports 120 shouldn't skew the composite. */
function clamp(score: number): number {
  return Math.min(100, Math.max(0, score));
}

export function geoScore(scores: GeoScores): GeoResult {
  const rows = GEO_WEIGHTS.map(({ key, name, weight }) => {
    const score = clamp(scores[key]);
    return { name, score, weight, weighted: round(score * weight) };
  });
  const overall = round(rows.reduce((sum, row) => sum + row.score * row.weight, 0));
  return { overall, rating: geoRating(overall), rows };
}

/** The breakdown table the geo-audit report uses. */
export function scoreTable(result: GeoResult): string {
  const lines = [
    "| Category | Score | Weight | Weighted Score |",
    "|---|---|---|---|",
    ...result.rows.map(
      (row) => `| ${row.name} | ${row.score}/100 | ${row.weight * 100}% | ${row.weighted} |`,
    ),
    `| **Overall GEO Score** | | | **${result.overall}/100 (${result.rating})** |`,
  ];
  return lines.join("\n");
}

export const DEFAULT_REPORT_NAME = "GEO-AUDIT-REPORT.md";

/** A report name the agent cannot use to write outside the workspace. */
export function reportFileName(name: string | undefined): string {
  const bare = basename((name ?? "").trim()).replace(/[^a-zA-Z0-9._-]/g, "-");
  if (!bare || bare.startsWith(".")) return DEFAULT_REPORT_NAME;
  return bare.toLowerCase().endsWith(".md") ? bare : `${bare}.md`;
}

/**
 * The tools a GEO team gets on top of its members: the scoring above, and a way to put the
 * finished report in the workspace, which the supervisor's sandboxed filesystem can't reach.
 */
export function geoTools(workspace: string, onReport?: (path: string) => void): StructuredTool[] {
  const scoreSchema = z.object(
    Object.fromEntries(
      GEO_WEIGHTS.map(({ key, name }) => [
        key,
        z.number().describe(`${name} score, 0-100, from the responsible teammate`),
      ]),
    ) as Record<GeoCategory, z.ZodNumber>,
  );

  const score = tool(
    async (scores: GeoScores) => {
      const result = geoScore(scores);
      return `Overall GEO Score: ${result.overall}/100 (${result.rating})\n\n${scoreTable(result)}`;
    },
    {
      name: "geo_score",
      description:
        "Compute the composite GEO score from the six category scores. Always use this instead of adding up the weights yourself.",
      schema: scoreSchema,
    },
  );

  const save = tool(
    async ({ markdown, filename }: { markdown: string; filename?: string }) => {
      const name = reportFileName(filename);
      const path = join(workspace, name);
      writeFileSync(path, markdown.endsWith("\n") ? markdown : `${markdown}\n`);
      onReport?.(path);
      return `Saved ${markdown.length} characters to ${path}`;
    },
    {
      name: "save_report",
      description:
        "Save the finished audit report into the user's workspace. Call this once, with the whole report as markdown.",
      schema: z.object({
        markdown: z.string().describe("The complete report, in markdown"),
        filename: z.string().optional().describe(`File name, defaulting to ${DEFAULT_REPORT_NAME}`),
      }),
    },
  );

  return [score, save] as StructuredTool[];
}
