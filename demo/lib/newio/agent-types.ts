import type { AgentType, SessionMode } from "../../../backend/src/newio/contract.ts";

/**
 * What the Runtime tab offers. The command is what the connector launches when none is given;
 * like Newio's CLI, it doesn't install anything, so the program must already be on PATH.
 */
export const AGENT_TYPE_OPTIONS: Array<{ type: AgentType; label: string; command: string }> = [
  {
    type: "claude-code",
    label: "Claude Code",
    command: "npx @agentclientprotocol/claude-agent-acp",
  },
  { type: "codex", label: "Codex", command: "npx @agentclientprotocol/codex-acp@1.13.0" },
  { type: "opencode", label: "OpenCode", command: "opencode acp" },
  { type: "gemini", label: "Gemini CLI", command: "npx @google/gemini-cli --experimental-acp" },
  { type: "agy", label: "Antigravity (agy)", command: "node demo/agy-acp/index.ts" },
  {
    type: "scripted",
    label: "Scripted demo agent (no model)",
    command: "node demo/newio-connector/scripted-agent.ts",
  },
  { type: "custom", label: "Custom ACP agent", command: "" },
];

export function agentTypeLabel(type: AgentType): string {
  return AGENT_TYPE_OPTIONS.find((option) => option.type === type)?.label ?? type;
}

export const SESSION_MODE_OPTIONS: Array<{ mode: SessionMode; label: string; hint: string }> = [
  {
    mode: "chat-shared",
    label: "chat-shared (default)",
    hint: "One hub session for DMs, groups and contact events; a focused session per Work Session and per cron job.",
  },
  {
    mode: "shared",
    label: "shared",
    hint: "One session handles every conversation and event. Best for coordinators; fills up fastest.",
  },
  {
    mode: "isolated",
    label: "isolated",
    hint: "One session per conversation, plus separate sessions for contact events and cron jobs.",
  },
];

/** The runtime's state as a word and a colour for the status dot */
export function runtimeStatus(status: string | undefined): { label: string; tone: string } {
  switch (status) {
    case "running":
      return { label: "Online", tone: "bg-emerald-500" };
    case "starting":
      return { label: "Starting…", tone: "bg-amber-500" };
    case "error":
      return { label: "Error", tone: "bg-rose-500" };
    default:
      return { label: "Offline", tone: "bg-muted-foreground/40" };
  }
}
