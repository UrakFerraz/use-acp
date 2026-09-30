/**
 * The Software Factory's owner colors, in one place: the waterfall's bars, the run cards' dots
 * and the trace's agent colors all read from here.
 *
 * The known owners map onto the data-viz reference palette's categorical slots, in an order
 * validated for the pairs that actually sit on adjacent waterfall rows (plan>build,
 * build>test, test>review, review>revise, ...): every such pair clears the CVD and
 * normal-vision floors in both modes (worst: quality/reviewer, CVD dE 9.1 light / 8.4 dark).
 * Light and dark are separate validated steps, exposed as CSS variables in global.css
 * (--factory-<owner>), so the bars follow the theme toggle. The engineer's request and git's
 * commits are deliberately neutral: they are identified by their icon and label, which keeps the
 * categorical slots for the agents and the quality blocks.
 *
 * Node-safe on purpose (no `src/` imports): demo/software-factory-acp imports it too.
 */

export interface ThemedColor {
  light: string;
  dark: string;
}

/** Validated owner colors. Keep global.css's --factory-* variables in sync. */
export const OWNER_COLORS = {
  planner: { light: "#eb6834", dark: "#d95926" },
  builder: { light: "#2a78d6", dark: "#3987e5" },
  quality: { light: "#1baf7a", dark: "#199e70" },
  reviewer: { light: "#eda100", dark: "#c98500" },
  documenter: { light: "#e87ba4", dark: "#d55181" },
  scout: { light: "#4a3aa7", dark: "#9085e9" },
  neutral: { light: "#8a8984", dark: "#8f8e89" },
} satisfies Record<string, ThemedColor>;

type KnownOwner = keyof typeof OWNER_COLORS;

/** For an agent this table doesn't know and whose config names no usable color. */
export const UNKNOWN_AGENT_COLOR: ThemedColor = { light: "#008300", dark: "#008300" };

/** The dark step of each known agent: what the config presets record as an agent's `color`. */
export const AGENT_COLORS: Record<string, string> = {
  planner: OWNER_COLORS.planner.dark,
  builder: OWNER_COLORS.builder.dark,
  scout: OWNER_COLORS.scout.dark,
  reviewer: OWNER_COLORS.reviewer.dark,
  documenter: OWNER_COLORS.documenter.dark,
};

export type OwnerIcon = "engineer" | "quality" | "git" | "agent";

export interface OwnerStyle {
  /** A CSS color: a theme-aware var(--factory-*) for known owners, else the configured hex */
  color: string;
  icon: OwnerIcon;
}

function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value);
}

function isKnown(owner: string): owner is KnownOwner {
  return Object.hasOwn(OWNER_COLORS, owner) && owner !== "neutral";
}

/** The CSS variable global.css defines for a known owner. */
export function ownerVar(owner: KnownOwner): string {
  return `var(--factory-${owner})`;
}

/**
 * The color and icon of a phase's owner. A known agent (or the quality owner) always takes its
 * validated palette slot, so every run reads the same; an agent the palette doesn't know takes
 * its configured color, else a fixed fallback.
 */
export function ownerStyle(
  phase: { kind: string; owner: string | null | undefined },
  agentColors: Record<string, string | null | undefined> = {},
): OwnerStyle {
  if (phase.kind === "engineer") return { color: ownerVar("neutral"), icon: "engineer" };
  const owner = phase.owner ?? "";
  if (phase.kind === "code") {
    return owner === "git"
      ? { color: ownerVar("neutral"), icon: "git" }
      : { color: ownerVar("quality"), icon: "quality" };
  }
  if (isKnown(owner)) return { color: ownerVar(owner), icon: "agent" };
  const configured = agentColors[owner];
  return { color: isHexColor(configured) ? configured : UNKNOWN_AGENT_COLOR.dark, icon: "agent" };
}

/** An agent's color as a plain hex (for the trace and the configs): configured, else defaults. */
export function agentColor(name: string, configured?: string | null): string {
  if (isHexColor(configured)) return configured;
  return AGENT_COLORS[name] ?? UNKNOWN_AGENT_COLOR.dark;
}
