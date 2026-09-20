import type { SessionConfigOption } from "@agentclientprotocol/sdk";

/** A running ACP agent a team can delegate to. Ports match demo/lib/agents.ts. */
export interface MemberSpec {
  id: string;
  name: string;
  wsUrl: string;
  /** What the supervisor is told this member is good at */
  description: string;
}

export const MEMBERS: MemberSpec[] = [
  {
    id: "opencode",
    name: "OpenCode",
    wsUrl: "ws://localhost:3006/message",
    description: "OpenCode CLI. Strong at writing and refactoring code across a repository.",
  },
  {
    id: "claude",
    name: "Claude Code",
    wsUrl: "ws://localhost:3003/message",
    description: "Claude Code. Strong at reading unfamiliar code, reviewing and explaining it.",
  },
  {
    id: "agy",
    name: "Antigravity",
    wsUrl: "ws://localhost:3007/message",
    description: "Antigravity (agy CLI) on Gemini. Strong at search, analysis and long context.",
  },
];

export interface TeamSpec {
  id: string;
  name: string;
  description: string;
  memberIds: string[];
}

export const TEAMS: [TeamSpec, ...TeamSpec[]] = [
  {
    id: "opencode-solo",
    name: "OpenCode solo",
    description: "One member: OpenCode",
    memberIds: ["opencode"],
  },
  {
    id: "pair",
    name: "Pair",
    description: "OpenCode writes, Claude Code reviews",
    memberIds: ["opencode", "claude"],
  },
  {
    id: "full-team",
    name: "Full team",
    description: "OpenCode, Claude Code and Antigravity",
    memberIds: ["opencode", "claude", "agy"],
  },
];

export const TEAM_CONFIG_ID = "team";

export function teamById(teamId: string): TeamSpec | undefined {
  return TEAMS.find((t) => t.id === teamId);
}

export function membersOf(team: TeamSpec): MemberSpec[] {
  return team.memberIds.flatMap((id) => {
    const member = MEMBERS.find((m) => m.id === id);
    return member ? [member] : [];
  });
}

/** The team picker the demo renders from the session's config options. */
export function teamConfigOptions(currentTeamId: string): SessionConfigOption[] {
  return [
    {
      id: TEAM_CONFIG_ID,
      name: "Team",
      category: TEAM_CONFIG_ID,
      type: "select",
      currentValue: currentTeamId,
      options: TEAMS.map((t) => ({ value: t.id, name: t.name, description: t.description })),
    },
  ];
}

/** The tool name a member is delegated through. */
export function toolNameFor(memberId: string): string {
  return `ask_${memberId.replaceAll(/[^a-zA-Z0-9_]/g, "_")}`;
}

/** Where a member's answer is filed, as the supervisor's filesystem tools see it. */
export function notePath(memberId: string, index: number): string {
  return `/notes/${memberId}-${String(index).padStart(2, "0")}.md`;
}

/** A readable title for one of the supervisor's own tool calls. */
export function toolCallTitle(name: string, input: string): string {
  let detail = input.trim();
  try {
    const parsed: unknown = JSON.parse(detail);
    if (parsed && typeof parsed === "object") {
      const first = Object.values(parsed).find((v) => typeof v === "string" && v.length > 0);
      detail = typeof first === "string" ? first : "";
    } else if (typeof parsed === "string") {
      detail = parsed;
    }
  } catch {
    // Not JSON: show the input as it came
  }
  const short = detail.length > 100 ? `${detail.slice(0, 97)}...` : detail;
  return short ? `${name}: ${short}` : name;
}

/**
 * The text of a tool result. LangChain hands back a ToolMessage, sometimes already
 * serialized, and printing that raw JSON in the client would be useless.
 */
export function toolOutputText(output: unknown): string {
  if (output === undefined || output === null) return "";
  if (typeof output === "string") return output;
  if (typeof output !== "object") return String(output);
  const record = output as { content?: unknown; kwargs?: { content?: unknown } };
  const content = record.content ?? record.kwargs?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .flatMap((part) =>
        typeof part === "string"
          ? [part]
          : typeof part === "object" && part && "text" in part && typeof part.text === "string"
            ? [part.text]
            : [],
      )
      .join("\n");
  }
  return JSON.stringify(output);
}

export function systemPrompt(team: TeamSpec, members: MemberSpec[]): string {
  const roster = members
    .map((m) => `- ${toolNameFor(m.id)}: ${m.name}. ${m.description}`)
    .join("\n");
  return `You lead a team of coding agents called "${team.name}". You do not edit the user's
repository yourself: your teammates do, each through its own tool.

Your teammates:
${roster}

How to work:
- Split the user's request into tasks and delegate them. Give each teammate the context it
  needs, since teammates cannot see this conversation or each other's replies.
- When tasks are independent, call several teammate tools in the SAME message so they run at
  the same time. Only chain calls when one truly depends on another's answer.
- Every teammate's answer is filed under /notes, and the tool result tells you the path.
  Your filesystem tools see only this shared notes space: read what was filed, and write your
  own findings there. It is shared by you and every teammate task, and survives across turns.
- You cannot read the user's repository yourself. Ask a teammate to read it for you.
- Finish by answering the user yourself: what was done, by whom, and what is left. Do not
  paste a teammate's whole reply; summarize it.`;
}
