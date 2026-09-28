import type {
  FactoryAgentSession,
  FactoryEnvelope,
  FactoryEvent,
  FactoryGateResult,
  FactoryPhase,
  FactoryRun,
  FactoryRunDetail,
} from "../../backend/src/contract.ts";
import type { RoleName } from "../software-factory-acp/adw-catalog.ts";

// Duplicated from roster.ts's ROLE_COLORS (kept private there): that module imports node:fs to
// validate prompt files exist on disk, so it cannot be pulled into the browser bundle. This is a
// browser-safe, view-only copy; keep the two in sync if a role's color ever changes.
const ROLE_COLORS: Record<string, string> = {
  planner: "#8b5cf6",
  builder: "#3b82f6",
  scout: "#10b981",
  reviewer: "#f59e0b",
  documenter: "#ec4899",
};

const DEFAULT_ROLE_COLOR = "#6b7280";

export type LaneKind = "engineer" | "agent" | "code";

export interface FactoryLane {
  id: string;
  label: string;
  kind: LaneKind;
  color?: string;
  role?: string;
}

/**
 * The swimlane rows for a run: the engineer (deterministic phases: commits, gate checks...)
 * first, then one lane per agent role that actually took part in this run, then the code lanes
 * (git, quality) that phases of kind "commit"/"test" land on.
 */
export function lanesFor(detail: Pick<FactoryRunDetail, "agents">): FactoryLane[] {
  const roleLanes: FactoryLane[] = [];
  const seen = new Set<string>();
  for (const agent of detail.agents as FactoryAgentSession[]) {
    if (seen.has(agent.role)) continue;
    seen.add(agent.role);
    roleLanes.push({
      id: `role:${agent.role}`,
      label: agent.role,
      kind: "agent",
      role: agent.role,
      color: ROLE_COLORS[agent.role as RoleName] ?? DEFAULT_ROLE_COLOR,
    });
  }

  return [
    { id: "engineer", label: "Engineer", kind: "engineer" },
    ...roleLanes,
    { id: "git", label: "Git", kind: "code" },
    { id: "quality", label: "Quality", kind: "code" },
  ];
}

export interface PhaseBlock {
  phase: FactoryPhase;
  /** Percentage (0-100) from the run's start to this phase's start */
  offsetPct: number;
  /** Percentage (0-100) width of this phase's span. Never zero, so a fast phase stays visible. */
  widthPct: number;
}

const MIN_BLOCK_WIDTH_PCT = 0.5;

/**
 * Where each phase sits on a 0-100% timeline running from the run's start to whichever is later:
 * the last phase to end, or now (so a still-running phase's block keeps growing).
 */
export function phaseBlocks(
  phases: FactoryPhase[],
  runStartIso: string,
  nowMs: number,
): PhaseBlock[] {
  const start = Date.parse(runStartIso);

  let end = nowMs;
  for (const phase of phases) {
    if (phase.endedAt) {
      const ended = Date.parse(phase.endedAt);
      if (ended > end) end = ended;
    }
  }
  const span = Math.max(end - start, 1);

  return phases.map((phase) => {
    if (!phase.startedAt) {
      return { phase, offsetPct: 100, widthPct: 0 };
    }
    const started = Date.parse(phase.startedAt);
    const finished = phase.endedAt
      ? Date.parse(phase.endedAt)
      : phase.status === "running"
        ? nowMs
        : started;

    const offsetPct = clampPct(((started - start) / span) * 100);
    const widthPct = Math.max(
      ((Math.max(finished, started) - started) / span) * 100,
      MIN_BLOCK_WIDTH_PCT,
    );
    return { phase, offsetPct, widthPct: Math.min(widthPct, 100 - offsetPct) };
  });
}

function clampPct(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/** Gate results grouped by phase, each list newest attempt last. */
export function gatesByPhase(gates: FactoryGateResult[]): Map<string, FactoryGateResult[]> {
  const map = new Map<string, FactoryGateResult[]>();
  for (const gate of gates) {
    const list = map.get(gate.phaseId) ?? [];
    list.push(gate);
    map.set(gate.phaseId, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.attempt - b.attempt);
  return map;
}

/** The envelope for a phase with the highest attempt number, or undefined when there is none. */
export function latestEnvelope(
  envelopes: FactoryEnvelope[],
  phaseId: string,
): FactoryEnvelope | undefined {
  let best: FactoryEnvelope | undefined;
  for (const envelope of envelopes) {
    if (envelope.phaseId !== phaseId) continue;
    if (!best || envelope.attempt >= best.attempt) best = envelope;
  }
  return best;
}

/** Events grouped by phase, run-level events (no phaseId) under the empty string key, oldest first. */
export function eventsByPhase(events: FactoryEvent[]): Map<string, FactoryEvent[]> {
  const map = new Map<string, FactoryEvent[]>();
  for (const event of events) {
    const key = event.phaseId ?? "";
    const list = map.get(key) ?? [];
    list.push(event);
    map.set(key, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.cursor - b.cursor);
  return map;
}

/** A short, human title for a run: what it is, over what request, falling back to its id. */
export function runTitle(run: FactoryRun): string {
  const request = run.attributes?.request;
  if (typeof request === "string" && request.trim().length > 0) {
    return request.length > 80 ? `${request.slice(0, 77)}...` : request;
  }
  return `${run.adw} · ${run.adwId}`;
}

export type StatusTone = "success" | "warning" | "danger" | "neutral";

/** A semantic tone for a run/phase/gate status, for consistent badge coloring across the view. */
export function statusTone(status: string): StatusTone {
  switch (status) {
    case "success":
      return "success";
    case "running":
      return "warning";
    case "failed":
    case "cancelled":
      return "danger";
    default:
      return "neutral";
  }
}

const STALE_AFTER_MS = 10 * 60 * 1000;

/** A "running" run that has not been updated in a while is probably an orphaned process. */
export function isStale(run: Pick<FactoryRun, "status" | "updatedAt">, nowMs: number): boolean {
  if (run.status !== "running") return false;
  return nowMs - Date.parse(run.updatedAt) > STALE_AFTER_MS;
}
