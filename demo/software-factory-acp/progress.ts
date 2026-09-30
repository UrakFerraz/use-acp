import type { PlanEntry, SessionUpdate, ToolKind } from "@agentclientprotocol/sdk";
import { FACTORY_META_KEY } from "../lib/factory-meta.ts";
import { TEAMMATE_META_KEY } from "../lib/teammates.ts";
import { type PlannedPhase, remainingPlanned } from "./adw-catalog.ts";

/** One phase's outcome, as tracked while a run executes -- enough to render its plan entry. */
export interface PhaseOutcome {
  name: string;
  kind: PlannedPhase["kind"];
  status: "running" | "success" | "fail";
  error?: string | null;
}

function entry(name: string, kind: PlannedPhase["kind"], status: PlanEntry["status"]): PlanEntry {
  return { content: name, priority: kind === "engineer" ? "low" : "medium", status };
}

/**
 * The run as an ACP plan: every phase that ran, in order, then what is still to come (the
 * catalog's certain phases after the last one that ran). PlanEntryStatus has no "failed", so a
 * failed phase renders as `completed` with `[failed: ...]` appended.
 */
export function planEntries(planned: PlannedPhase[], actual: PhaseOutcome[]): PlanEntry[] {
  const ran = actual.map((outcome) => {
    if (outcome.status === "running") return entry(outcome.name, outcome.kind, "in_progress");
    const done = entry(outcome.name, outcome.kind, "completed");
    if (outcome.status === "fail") {
      done.content += outcome.error ? ` [failed: ${outcome.error}]` : " [failed]";
    }
    return done;
  });
  const upcoming = remainingPlanned(
    planned,
    actual.map((o) => o.name),
  ).map((phase) => entry(phase.name, phase.kind, "pending"));
  return [...ran, ...upcoming];
}

export interface ToolCallPhase {
  phaseId: string;
  name: string;
  kind: PlannedPhase["kind"];
  owner?: PlannedPhase["owner"];
}

/** Maps a phase's kind/owner to the ToolKind icon the client renders for its tool_call. */
function toolKindFor(phase: ToolCallPhase): ToolKind {
  if (phase.kind === "code") return "execute";
  if (phase.kind === "engineer") return "other";
  if (phase.owner === "builder") return "edit";
  return "think";
}

/**
 * The opening `tool_call` update for one phase, so the timeline shows a card per phase (in
 * addition to the run-level plan). `_meta[TEAMMATE_META_KEY]` keys the teammates panel entry by
 * phaseId (not just role), so `plan`, `build`, `fix_1` etc. each get their own panel card even
 * when they share a role/member.
 */
export function phaseToolCall(
  adwId: string,
  phase: ToolCallPhase,
  roleLabel?: string,
): SessionUpdate {
  return {
    sessionUpdate: "tool_call",
    toolCallId: `${adwId}:${phase.phaseId}`,
    title: roleLabel ? `${phase.name} (${roleLabel})` : phase.name,
    kind: toolKindFor(phase),
    status: "in_progress",
    _meta: {
      [TEAMMATE_META_KEY]: { memberId: phase.phaseId, memberName: roleLabel ?? phase.name },
      [FACTORY_META_KEY]: { adwId, phaseId: phase.phaseId },
    },
  };
}

export interface RunSummaryPhase {
  name: string;
  status: PhaseOutcome["status"];
  error?: string | null;
}

export interface RunSummary {
  adwId: string;
  adw: string;
  status: "success" | "fail" | "cancelled";
  reason?: string;
  phases: RunSummaryPhase[];
}

/** The final markdown the chat gets when a run ends, summarizing what each phase did. */
export function summaryMarkdown(run: RunSummary): string {
  const lines: string[] = [];
  const headline =
    run.status === "success"
      ? `**${run.adw}** finished successfully.`
      : run.status === "cancelled"
        ? `**${run.adw}** was cancelled.`
        : `**${run.adw}** failed${run.reason ? `: ${run.reason}` : "."}`;
  lines.push(headline, "");

  for (const phase of run.phases) {
    const icon = phase.status === "success" ? "✅" : phase.status === "fail" ? "❌" : "•";
    const error = phase.error ? `: ${phase.error.split("\n")[0]}` : "";
    lines.push(`${icon} \`${phase.name}\`${error}`);
  }

  return lines.join("\n");
}
