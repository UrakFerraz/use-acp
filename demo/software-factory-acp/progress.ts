import type { PlanEntry, SessionUpdate, ToolKind } from "@agentclientprotocol/sdk";
import { FACTORY_META_KEY } from "../lib/factory-meta.ts";
import { TEAMMATE_META_KEY } from "../lib/teammates.ts";
import type { PlannedPhase } from "./adw-catalog.ts";

/** One phase's outcome, as tracked while a run executes — enough to render its plan entry. */
export interface PhaseOutcome {
  name: string;
  status: "pending" | "running" | "success" | "failed" | "skipped";
  error?: string;
}

/**
 * Maps the ADW's planned phase list plus what actually happened so far into ACP `PlanEntry[]`.
 * PlanEntryStatus has no "failed": a failed phase renders as `completed`, with `[failed: ...]`
 * appended to its content, so the client's plan UI (which only knows pending/in_progress/
 * completed) still shows something happened without needing a fourth status it doesn't support.
 * A phase the run never got to (still "pending"/"skipped" in `actual`, or missing entirely once
 * the run has already failed and aborted before reaching it) renders as `pending`.
 */
export function planEntries(planned: PlannedPhase[], actual: PhaseOutcome[]): PlanEntry[] {
  const byName = new Map(actual.map((o) => [o.name, o]));
  return planned.map((phase) => {
    const outcome = byName.get(phase.name);
    const priority = phase.kind === "engineer" ? "low" : "medium";
    if (!outcome || outcome.status === "pending") {
      return { content: phase.name, priority, status: "pending" };
    }
    if (outcome.status === "running") {
      return { content: phase.name, priority, status: "in_progress" };
    }
    if (outcome.status === "failed") {
      const suffix = outcome.error ? ` [failed: ${outcome.error}]` : " [failed]";
      return { content: `${phase.name}${suffix}`, priority, status: "completed" };
    }
    if (outcome.status === "skipped") {
      return { content: `${phase.name} [skipped]`, priority, status: "pending" };
    }
    return { content: phase.name, priority, status: "completed" };
  });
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
  summary?: string;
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
    const icon =
      phase.status === "success"
        ? "✅"
        : phase.status === "failed"
          ? "❌"
          : phase.status === "skipped"
            ? "⏭️"
            : "•";
    const summary = phase.summary ? `: ${phase.summary}` : "";
    lines.push(`${icon} \`${phase.name}\`${summary}`);
  }

  return lines.join("\n");
}
