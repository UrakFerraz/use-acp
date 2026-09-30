import type {
  FactoryAgentSession,
  FactoryEnvelope,
  FactoryEvent,
  FactoryGateResult,
  FactoryPhaseStatus,
  FactoryRun,
  FactoryRunStatus,
} from "../../backend/src/contract.ts";

/** Grouping and labelling helpers the run page reads the trace through. */

export type StatusTone = "success" | "warning" | "danger" | "neutral";

export function statusTone(status: FactoryRunStatus | FactoryPhaseStatus): StatusTone {
  switch (status) {
    case "success":
      return "success";
    case "running":
      return "warning";
    case "fail":
    case "cancelled":
      return "danger";
    default:
      return "neutral";
  }
}

function groupBy<T>(items: T[], key: (item: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item) ?? "";
    const list = out.get(k) ?? [];
    list.push(item);
    out.set(k, list);
  }
  return out;
}

/** Events per phase, in arrival order (cursor); run-level events under "". */
export function eventsByPhase(events: FactoryEvent[]): Map<string, FactoryEvent[]> {
  return groupBy(
    [...events].sort((a, b) => a.cursor - b.cursor),
    (e) => e.phaseId,
  );
}

/** Gate results per phase, by attempt then gate. */
export function gatesByPhase(gates: FactoryGateResult[]): Map<string, FactoryGateResult[]> {
  return groupBy(
    [...gates].sort((a, b) => a.attempt - b.attempt || a.gate.localeCompare(b.gate)),
    (g) => g.phaseId,
  );
}

/** Envelopes per phase, in the order they were produced. */
export function envelopesByPhase(envelopes: FactoryEnvelope[]): Map<string, FactoryEnvelope[]> {
  return groupBy(
    [...envelopes].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.attempt - b.attempt),
    (e) => e.phaseId,
  );
}

/** Each agent's configured color, for owners the palette doesn't know. */
export function agentColors(agents: FactoryAgentSession[]): Record<string, string | null> {
  return Object.fromEntries(agents.map((a) => [a.agent, a.color]));
}

/** What a run is about: its request, else its ADW and id. */
export function runTitle(run: Pick<FactoryRun, "request" | "adwName" | "adwId">): string {
  const request = run.request?.replace(/\s+/g, " ").trim();
  return request || `${run.adwName ?? "adw"} · ${run.adwId}`;
}

/** The catalog id of an `adw_<id>` script name (the last one, for a chained run). */
export function adwIdOf(adwName: string | null): string | null {
  const last = adwName?.split(" + ").pop()?.trim();
  return last?.startsWith("adw_") ? last.slice(4) : null;
}

const STALE_MS = 10 * 60 * 1000;

/** A run still "running" whose trace went quiet: its process most likely died. */
export function isStale(run: Pick<FactoryRun, "status" | "updatedAt">, nowMs: number): boolean {
  return run.status === "running" && nowMs - Date.parse(run.updatedAt) > STALE_MS;
}

/** A run's elapsed time: to its end, or to now while it runs. */
export function runDurationMs(
  run: Pick<FactoryRun, "status" | "startedAt" | "endedAt">,
  nowMs: number,
): number {
  const start = Date.parse(run.startedAt);
  const end = run.endedAt ? Date.parse(run.endedAt) : run.status === "running" ? nowMs : start;
  return Math.max(0, end - start);
}
