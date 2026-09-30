import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { NotificationEvent } from "../../src/state/types.js";
import { factoryMeta } from "./factory-meta.ts";
import { timingMeta, timingUnknown } from "./timing-meta.ts";

/**
 * The `_meta` key demo/teams-acp tags a teammate's updates with, so the demo can show each
 * teammate's work apart from the supervisor's own conversation.
 */
export const TEAMMATE_META_KEY = "use-acp/teammate";

export interface TeammateMeta {
  memberId: string;
  memberName: string;
  /** The task it was given, on the opening tool call */
  task?: string;
  /** A piece of the teammate's answer as it streams */
  delta?: string;
  /** A tool the teammate itself ran */
  tool?: string;
  /** Why a failed phase failed: cancelled, or the user must act */
  outcome?: "cancelled" | "blocked" | "failed";
  attempt?: number;
  retries?: number;
}

export type TeammateStatus = "working" | "completed" | "failed" | "cancelled" | "blocked";

export interface TeammateState {
  memberId: string;
  name: string;
  status: TeammateStatus;
  task?: string;
  /** Everything it has said so far, from the live stream */
  text: string;
  /** What it ran, most recent last */
  tools: string[];
  /** Its answer as filed when it finished; the only text a reopened session has */
  finalText?: string;
  /** When its first update arrived, client-side */
  startedAt: number;
  /** When it reached a terminal status; unset while it is still working */
  endedAt?: number;
  durationMs?: number;
  attempt?: number;
  retries?: number;
}

function teammateMeta(update: SessionUpdate): TeammateMeta | undefined {
  const meta = (update as { _meta?: Record<string, unknown> })._meta?.[TEAMMATE_META_KEY];
  if (!meta || typeof meta !== "object") return undefined;
  const value = meta as TeammateMeta;
  return typeof value.memberId === "string" ? value : undefined;
}

function updateText(update: SessionUpdate): string {
  if (update.sessionUpdate !== "tool_call_update" && update.sessionUpdate !== "tool_call")
    return "";
  return (update.content ?? [])
    .flatMap((item) =>
      item.type === "content" && item.content.type === "text" ? [item.content.text] : [],
    )
    .join("\n");
}

const isTerminalStatus = (status: TeammateStatus) => status !== "working";

/**
 * The teammates of the current session, in the order they started. Updates the supervisor
 * made itself carry no teammate meta, so they never reach the panel.
 */
export function teammateStates(notifications: NotificationEvent[]): TeammateState[] {
  const byId = new Map<string, TeammateState>();

  for (const notification of notifications) {
    if (notification.type !== "session_notification") continue;
    const update = notification.data.update;
    const meta = teammateMeta(update);
    if (!meta) continue;

    let state = byId.get(meta.memberId);
    if (!state) {
      state = {
        memberId: meta.memberId,
        name: meta.memberName || meta.memberId,
        status: "working",
        text: "",
        tools: [],
        // The server sends no timestamps, but the client stamps every notification on
        // arrival, so a teammate's wall-clock duration is already here for the taking.
        startedAt: notification.timestamp,
      };
      byId.set(meta.memberId, state);
    }
    if (meta.task) state.task = meta.task;
    if (meta.delta) state.text += meta.delta;
    if (meta.tool) state.tools.push(meta.tool);
    if (typeof meta.attempt === "number") state.attempt = meta.attempt;
    if (typeof meta.retries === "number") state.retries = meta.retries;

    const fMeta = factoryMeta(update as { _meta?: Record<string, unknown> });
    if (fMeta) {
      if (typeof fMeta.attempt === "number" && state.attempt === undefined)
        state.attempt = fMeta.attempt;
    }

    if (update.sessionUpdate === "tool_call_update" || update.sessionUpdate === "tool_call") {
      // Terminal statuses are final. A late in_progress never reopens a finished card.
      if (!isTerminalStatus(state.status)) {
        if (update.status === "completed") {
          state.status = "completed";
        } else if (update.status === "failed") {
          if (meta.outcome === "cancelled") {
            state.status = "cancelled";
          } else if (meta.outcome === "blocked") {
            state.status = "blocked";
          } else {
            state.status = "failed";
          }
        }
        if (isTerminalStatus(state.status) && state.endedAt === undefined) {
          state.endedAt = notification.timestamp;
          const withMeta = update as { _meta?: Record<string, unknown> };
          const explicitDuration = timingMeta(withMeta);
          state.durationMs = timingUnknown(withMeta)
            ? undefined
            : (explicitDuration ?? Math.max(0, notification.timestamp - state.startedAt));
        }
      } else {
        const explicitDuration = timingMeta(update as { _meta?: Record<string, unknown> });
        if (explicitDuration !== null) {
          state.durationMs = explicitDuration;
        }
      }
      const final = updateText(update);
      if (final) state.finalText = final;
    }
  }

  return [...byId.values()];
}

/** The last few lines of what a teammate has said, for the card's live tail. */
export function textTail(text: string, lines = 6): string {
  return text.split("\n").filter(Boolean).slice(-lines).join("\n");
}
