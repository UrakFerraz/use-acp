import type { ContextKind, GroupBy } from "../../backend/src/contract.ts";
import { ownerVar } from "./factory-palette.ts";

/**
 * Display names and colors for the observability dimensions (harness, vendor, effort, context
 * kind), so every badge, legend and chart reads the same.
 *
 * Colors reuse the Software Factory's validated categorical slots (factory-palette.ts, exposed as
 * --factory-* CSS variables with light and dark steps) instead of inventing new hues: vendors get
 * three well-separated slots, harnesses the others, and anything unknown the neutral one. Nothing
 * here is the only signal: every colored mark also has its label.
 */

const NEUTRAL = ownerVar("neutral");

export interface DimensionStyle {
  label: string;
  /** A CSS color that follows the theme */
  color: string;
}

const HARNESSES: Record<string, DimensionStyle> = {
  direct: { label: "Direct", color: NEUTRAL },
  teams: { label: "Agents Teams", color: ownerVar("scout") },
  "software-factory": { label: "Software Factory", color: ownerVar("reviewer") },
  custom: { label: "Custom", color: ownerVar("documenter") },
  // Newio's own teal (global.css), the one harness with a color of its own
  newio: { label: "Newio", color: "var(--newio-accent)" },
};

const VENDORS: Record<string, DimensionStyle> = {
  anthropic: { label: "Anthropic", color: ownerVar("planner") },
  openai: { label: "OpenAI", color: ownerVar("quality") },
  google: { label: "Google", color: ownerVar("builder") },
};

const CONTEXT_KINDS: Record<ContextKind, string> = {
  session: "Main session",
  teammate: "Teammate",
  factory_agent: "Factory agent",
  subagent: "Subagent",
};

const EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"];

function titleCase(value: string): string {
  return value.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function harnessStyle(harness: string | null | undefined): DimensionStyle {
  if (!harness) return { label: "Unknown", color: NEUTRAL };
  return HARNESSES[harness] ?? { label: titleCase(harness), color: NEUTRAL };
}

export function vendorStyle(vendor: string | null | undefined): DimensionStyle {
  if (!vendor) return { label: "Unknown vendor", color: NEUTRAL };
  return VENDORS[vendor] ?? { label: titleCase(vendor), color: NEUTRAL };
}

export function contextKindLabel(kind: ContextKind): string {
  return CONTEXT_KINDS[kind];
}

export function effortLabel(effort: string | null | undefined): string | null {
  return effort ? titleCase(effort) : null;
}

/** Orders efforts low < medium < high; an effort this list doesn't know sorts after them. */
export function effortRank(effort: string | null | undefined): number {
  if (!effort) return -1;
  const rank = EFFORTS.indexOf(effort.toLowerCase());
  return rank === -1 ? EFFORTS.length : rank;
}

/** "sonnet · high": the model and its effort, as one badge reads them. */
export function modelEffortLabel(
  model: string | null | undefined,
  effort: string | null | undefined,
): string | null {
  if (!model) return effort ? (effortLabel(effort) as string) : null;
  return effort ? `${model} · ${effort}` : model;
}

/**
 * The categorical slots a multi-context chart (the footprint's stacked areas) assigns in this
 * fixed order. Validated as a sequence with the dataviz palette checker in both modes (worst
 * adjacent CVD dE 9.1 light / 8.4 dark); three light steps sit under 3:1 against the surface,
 * which is why every series also carries a label. Hues are never cycled: past the last slot a
 * series folds into the neutral "Other".
 */
const SERIES = (["builder", "planner", "quality", "reviewer", "documenter", "scout"] as const).map(
  (slot) => ownerVar(slot),
);

export const SERIES_SLOTS = SERIES.length;

export function seriesColor(index: number): string {
  return SERIES[index] ?? NEUTRAL;
}

export const GROUP_BY_LABELS: Record<GroupBy, string> = {
  agent: "Agent",
  model: "Model",
  session: "Session",
  harness: "Harness",
  vendor: "Vendor",
  effort: "Effort",
  context: "Context",
};

/** A group key as the breakdown table labels it. */
export function groupLabel(groupBy: GroupBy, key: string | null, label: string | null): string {
  switch (groupBy) {
    case "harness":
      return harnessStyle(key).label;
    case "vendor":
      return vendorStyle(key).label;
    case "effort":
      return effortLabel(key) ?? "No effort";
    case "model":
      return key ?? "No model";
    default:
      return label ?? key ?? "—";
  }
}

/** The color a group's badge takes, for the dimensions that have one. */
export function groupColor(groupBy: GroupBy, key: string | null): string | null {
  if (groupBy === "harness") return harnessStyle(key).color;
  if (groupBy === "vendor") return vendorStyle(key).color;
  return null;
}

export type TimeRange = "15m" | "1h" | "24h" | "7d" | "all";

const RANGE_MS: Record<Exclude<TimeRange, "all">, number> = {
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

export const TIME_RANGES: Array<{ value: TimeRange; label: string }> = [
  { value: "15m", label: "Last 15 min" },
  { value: "1h", label: "Last hour" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "all", label: "All time" },
];

/** The `from` a range asks the backend for, fixed at the moment it is chosen or refreshed. */
export function rangeStart(range: TimeRange, now: number = Date.now()): string | undefined {
  return range === "all" ? undefined : new Date(now - RANGE_MS[range]).toISOString();
}
