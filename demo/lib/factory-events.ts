import type {
  FactoryAgentEndPayload,
  FactoryAgentStartPayload,
  FactoryEvent,
  FactoryEventType,
  FactoryToolCallPayload,
} from "../../backend/src/contract.ts";

/**
 * Reading the factory's events (upstream visualizer's lib/events.ts): typed views of the payloads
 * the tracer writes, and one-line labels for the event list.
 */

export type EventTone = "success" | "danger" | "info" | "muted";

/** How an event type reads in the list: the tone of its type badge (text, never a data color). */
export const EVENT_TONE: Record<FactoryEventType, EventTone> = {
  phase_start: "muted",
  phase_end: "muted",
  agent_start: "info",
  agent_end: "success",
  tool_call: "muted",
  handoff: "info",
  gate_pass: "success",
  gate_fail: "danger",
  log: "muted",
  error: "danger",
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function parseToolCall(event: FactoryEvent): FactoryToolCallPayload {
  return asRecord(event.payload) as FactoryToolCallPayload;
}

export function parseAgentStart(event: FactoryEvent): FactoryAgentStartPayload {
  return asRecord(event.payload) as FactoryAgentStartPayload;
}

export function parseAgentEnd(event: FactoryEvent): FactoryAgentEndPayload {
  return asRecord(event.payload) as FactoryAgentEndPayload;
}

/** An event's outcome, where it has one: `ok: false` is a failure, anything else is fine. */
export function payloadOk(event: FactoryEvent): boolean {
  return asRecord(event.payload).ok !== false;
}

/** How long a spanned event (a tool call) took, in ms. */
export function eventDuration(event: FactoryEvent): number | null {
  const payload = asRecord(event.payload);
  if (typeof payload.duration_ms === "number") return payload.duration_ms;
  if (!event.endedAt) return null;
  return Date.parse(event.endedAt) - Date.parse(event.startedAt);
}

const ARG_KEYS = [
  "command",
  "cmd",
  "file_path",
  "path",
  "pattern",
  "query",
  "url",
  "prompt",
  "description",
];
const LABEL_CHARS = 160;

/** The one argument that says what a tool call did, flattened to a line. */
export function argsSummary(args: unknown): string {
  if (typeof args === "string") return oneLine(args);
  const record = asRecord(args);
  for (const key of ARG_KEYS) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return oneLine(value);
    if (Array.isArray(value) && value.length) return oneLine(value.join(" "));
  }
  return "";
}

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > LABEL_CHARS ? `${flat.slice(0, LABEL_CHARS - 1)}…` : flat;
}

/** The line an event shows in the list. */
export function eventLabel(event: FactoryEvent): string {
  const payload = asRecord(event.payload);
  switch (event.type) {
    case "tool_call": {
      const name = event.name ?? parseToolCall(event).tool ?? "tool";
      const args = argsSummary(parseToolCall(event).args);
      return args && !name.includes(args) ? oneLine(`${name}: ${args}`) : oneLine(name);
    }
    case "gate_pass":
    case "gate_fail": {
      const violations = Array.isArray(payload.violations) ? payload.violations.length : 0;
      const attempt = typeof payload.attempt === "number" ? ` · attempt ${payload.attempt}` : "";
      return `${event.name ?? "gate"}${violations ? ` · ${violations} violation(s)` : ""}${attempt}`;
    }
    case "log": {
      const entries = Object.entries(payload)
        .filter(([, v]) => v !== null && v !== undefined && typeof v !== "object")
        .map(([k, v]) => `${k}=${String(v)}`);
      return oneLine(`${event.name ?? "log"}${entries.length ? ` ${entries.join(" ")}` : ""}`);
    }
    case "error":
      return oneLine(`${event.name ?? "error"}: ${String(payload.error ?? payload.reason ?? "")}`);
    case "handoff":
      return oneLine(String(payload.summary || event.name || "handoff"));
    case "phase_end":
      return `${event.name ?? "phase"} · ${String(payload.status ?? "")}`;
    default:
      return oneLine(event.name ?? event.type);
  }
}
