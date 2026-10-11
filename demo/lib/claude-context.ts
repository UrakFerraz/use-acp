/**
 * Claude Code's `/context` report, read from the markdown the agent answers with.
 *
 * `/context` is a local command: claude-agent-acp runs it without calling the model and forwards
 * the report as message text (twice, once per SDK message that carries it). The structured twin
 * of the report rides only on raw SDK messages, which a session has to opt in to; the markdown
 * is what every session gets, so that is what is parsed. Its figures are abbreviated the way
 * `/context` prints them ("220.5k", "~190", "< 20"): each one keeps its text beside the number.
 *
 * It is the agent's own format and can change under us, so the parser takes what it recognises
 * and leaves the rest: an unknown section is skipped, a missing one is an empty list.
 */

/** `used` occupies the window; `deferred` rows are tool schemas kept outside it */
export type ContextCategoryKind = "used" | "free" | "buffer" | "deferred";

export interface ContextTokens {
  /** The figure as a number: 3500 for "3.5k", 20 for "< 20" */
  tokens: number;
  /** The figure as the report printed it */
  text: string;
}

export interface ContextCategory extends ContextTokens {
  name: string;
  /** Of the window, 0-100, as the report printed it; null when it gave none */
  percent: number | null;
  kind: ContextCategoryKind;
}

export interface ClaudeContextReport {
  model: string | null;
  usedTokens: number;
  maxTokens: number;
  /** 0-100, as the report printed it */
  percent: number | null;
  categories: ContextCategory[];
  mcpTools: Array<ContextTokens & { name: string; server: string }>;
  agents: Array<ContextTokens & { name: string; source: string }>;
  memoryFiles: Array<ContextTokens & { type: string; path: string }>;
  skills: Array<ContextTokens & { name: string; source: string }>;
}

const HEADING = "## Context Usage";

/** "3.5k", "1m", "852", "1,204", "~190", "< 20": null for anything that is not a count. */
export function parseTokenFigure(text: string): number | null {
  const match = /^[~<≈\s]*([\d,]*\.?\d+)\s*([kmb])?(?:\s*tokens)?$/i.exec(text.trim());
  if (!match) return null;
  const value = Number((match[1] as string).replaceAll(",", ""));
  if (!Number.isFinite(value)) return null;
  const scale = { k: 1e3, m: 1e6, b: 1e9 }[(match[2] ?? "").toLowerCase()] ?? 1;
  return Math.round(value * scale);
}

function categoryKind(name: string): ContextCategoryKind {
  const lower = name.toLowerCase();
  if (lower.includes("(deferred)")) return "deferred";
  if (lower.includes("free space")) return "free";
  if (lower.includes("buffer")) return "buffer";
  return "used";
}

/** The data rows of each `###` section's table, keyed by the section's name in lower case. */
function sections(report: string): Map<string, string[][]> {
  const out = new Map<string, string[][]>();
  let rows: string[][] | null = null;
  let header = true;
  for (const line of report.split("\n")) {
    const text = line.trim();
    if (text.startsWith("### ")) {
      rows = [];
      header = true;
      out.set(text.slice(4).trim().toLowerCase(), rows);
      continue;
    }
    if (!rows || !text.startsWith("|")) continue;
    // The separator under the header row: |------|------|
    if (/^\|[\s:|-]+\|?$/.test(text)) continue;
    if (header) {
      header = false;
      continue;
    }
    rows.push(
      text
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim()),
    );
  }
  return out;
}

/** A section's rows as items, leaving out any whose token cell is not a count. */
function items<T>(
  rows: string[][] | undefined,
  tokenCell: number,
  build: (cells: string[]) => T,
): Array<T & ContextTokens> {
  return (rows ?? []).flatMap((cells) => {
    const text = cells[tokenCell] ?? "";
    const tokens = parseTokenFigure(text);
    return tokens === null ? [] : [{ ...build(cells), tokens, text }];
  });
}

/**
 * Reads a `/context` report out of an agent's message text; null when the text is not one. A
 * text holding the report more than once (the agent forwards it twice) yields the first.
 */
export function parseContextReport(markdown: string): ClaudeContextReport | null {
  const start = markdown.indexOf(HEADING);
  if (start === -1) return null;
  const next = markdown.indexOf(HEADING, start + HEADING.length);
  const report = markdown.slice(start, next === -1 ? undefined : next);

  const totals = /\*\*Tokens:\*\*\s*(\S+)\s*\/\s*(\S+)(?:\s*\((\d+(?:\.\d+)?)%\))?/.exec(report);
  const usedTokens = totals ? parseTokenFigure(totals[1] as string) : null;
  const maxTokens = totals ? parseTokenFigure(totals[2] as string) : null;
  const tables = sections(report);
  const categories = items(tables.get("estimated usage by category"), 1, (cells) => {
    const percent = Number.parseFloat(cells[2] ?? "");
    const name = cells[0] ?? "";
    return { name, percent: Number.isFinite(percent) ? percent : null, kind: categoryKind(name) };
  });
  if (usedTokens === null || maxTokens === null || categories.length === 0) return null;

  return {
    model: /\*\*Model:\*\*\s*(\S+)/.exec(report)?.[1] ?? null,
    usedTokens,
    maxTokens,
    percent: totals?.[3] === undefined ? null : Number(totals[3]),
    categories,
    mcpTools: items(tables.get("mcp tools"), 2, (c) => ({ name: c[0] ?? "", server: c[1] ?? "" })),
    agents: items(tables.get("custom agents"), 2, (c) => ({
      name: c[0] ?? "",
      source: c[1] ?? "",
    })),
    memoryFiles: items(tables.get("memory files"), 2, (c) => ({
      type: c[0] ?? "",
      path: c[1] ?? "",
    })),
    skills: items(tables.get("skills"), 2, (c) => ({ name: c[0] ?? "", source: c[1] ?? "" })),
  };
}

/** One square of the report's grid: a used category (by its place in `categories`), or room */
export type ContextCell =
  | { kind: "used"; category: number }
  | { kind: "free" }
  | { kind: "buffer" };

/**
 * The report as `/context` draws it: a grid of squares, each worth the same share of the window.
 * Used categories come first in the report's order, each with at least one square so a small
 * one is not lost; the compaction buffer sits at the end; what is between is free. Deferred rows
 * are outside the window and get no square.
 */
export function contextGrid(report: ClaudeContextReport, cells = 200): ContextCell[] {
  if (report.maxTokens <= 0 || cells <= 0) return [];
  const share = (tokens: number) => Math.round((tokens / report.maxTokens) * cells);

  const used: ContextCell[] = [];
  report.categories.forEach((category, index) => {
    if (category.kind !== "used" || category.tokens <= 0) return;
    const squares = Math.max(1, share(category.tokens));
    for (let i = 0; i < squares; i++) used.push({ kind: "used", category: index });
  });
  const filled = used.slice(0, cells);
  const reserve = report.categories
    .filter((c) => c.kind === "buffer")
    .reduce((sum, c) => sum + c.tokens, 0);
  const buffer = Math.min(cells - filled.length, reserve > 0 ? Math.max(1, share(reserve)) : 0);
  const free = cells - filled.length - buffer;
  return [
    ...filled,
    ...Array.from({ length: free }, (): ContextCell => ({ kind: "free" })),
    ...Array.from({ length: buffer }, (): ContextCell => ({ kind: "buffer" })),
  ];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The rows of a saved list that still have a count and its text; anything else is left out. */
function savedItems<T>(value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item) => isRecord(item) && typeof item.tokens === "number" && typeof item.text === "string",
  ) as T[];
}

/**
 * A report read back from where it was saved, which is JSON of no promised shape: null unless it
 * still has its totals and its categories, with any list it lost read as empty.
 */
export function savedContextReport(value: unknown): ClaudeContextReport | null {
  if (!isRecord(value)) return null;
  const { usedTokens, maxTokens, percent, model } = value;
  const categories = savedItems<ContextCategory>(value.categories).filter(
    (c) => typeof c.name === "string" && ["used", "free", "buffer", "deferred"].includes(c.kind),
  );
  if (typeof usedTokens !== "number" || typeof maxTokens !== "number" || categories.length === 0) {
    return null;
  }
  return {
    model: typeof model === "string" ? model : null,
    usedTokens,
    maxTokens,
    percent: typeof percent === "number" ? percent : null,
    categories,
    mcpTools: savedItems(value.mcpTools),
    agents: savedItems(value.agents),
    memoryFiles: savedItems(value.memoryFiles),
    skills: savedItems(value.skills),
  };
}
