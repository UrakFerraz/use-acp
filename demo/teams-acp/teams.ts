import type { SessionConfigOption } from "@agentclientprotocol/sdk";

/** A running ACP agent a team can delegate to. Ports match demo/lib/agents.ts. */
export interface MemberSpec {
  id: string;
  name: string;
  wsUrl: string;
  /** What the supervisor is told this member is good at */
  description: string;
  /** A standing brief prepended to every task, for members with a fixed role */
  instructions?: string;
  /** The model this member should run on, matched against what its agent offers */
  model?: string;
  /** The effort/thinking level to run at ("low", "medium", "high") */
  effort?: string;
}

/** What a member is actually sent: its standing brief, then the task at hand. */
export function memberTask(member: MemberSpec, task: string): string {
  return member.instructions ? `${member.instructions}\n\n## This task\n${task}` : task;
}

const SINGLE_MEMBERS: MemberSpec[] = [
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

// The GEO toolkit (github.com/zubair-trabzada/geo-seo-claude) installs its skills and
// subagents into Claude Code, so every GEO member is a Claude Code session of its own.
const CLAUDE_WS = "ws://localhost:3003/message";

function geoBrief(role: string, skills: string, category: string): string {
  return `You are the ${role} on a GEO (Generative Engine Optimization) audit team.

Use the GEO toolkit installed in this Claude Code: ${skills}. Prefer those skills and
subagents over improvising, and use their scripts where they have them.

Report back, briefly:
1. "${category} score: N/100" on its own line, where N is your category score.
2. Findings grouped as Critical / High / Medium / Low, each with the page URL it applies to.
3. The concrete fixes you would make, most valuable first.

Audit only what your role covers; teammates handle the other dimensions.

Do not write any files. The team files your answer for you, and the supervisor writes the one
report. Reply with your findings instead of saving them.`;
}

// A GEO audit fans out to five sessions at once, so each runs on Sonnet at medium effort
const GEO_MODEL = "sonnet";
const GEO_EFFORT = "medium";

const GEO_MEMBERS: MemberSpec[] = (
  [
    {
      id: "geo-visibility",
      name: "GEO AI Visibility",
      wsUrl: CLAUDE_WS,
      description:
        "AI citability, crawler access, llms.txt and brand mentions. Reports the Citability and Brand Authority scores.",
      instructions: `${geoBrief(
        "AI visibility specialist",
        "the geo-ai-visibility subagent, plus the geo-citability, geo-crawlers, geo-llmstxt and geo-brand-mentions skills",
        "Citability",
      )}

Report a second line, "Brand Authority score: N/100", for the brand and entity signals.`,
    },
    {
      id: "geo-platform",
      name: "GEO Platform",
      wsUrl: CLAUDE_WS,
      description:
        "Readiness for Google AI Overviews, ChatGPT, Perplexity, Gemini and Bing Copilot. Reports the Platform Optimization score.",
      instructions: geoBrief(
        "platform optimization specialist",
        "the geo-platform-analysis subagent and the geo-platform-optimizer skill",
        "Platform Optimization",
      ),
    },
    {
      id: "geo-technical",
      name: "GEO Technical",
      wsUrl: CLAUDE_WS,
      description:
        "Crawlability, indexability, rendering, Core Web Vitals and security. Reports the Technical GEO score.",
      instructions: geoBrief(
        "technical specialist",
        "the geo-technical subagent and the geo-technical skill",
        "Technical GEO",
      ),
    },
    {
      id: "geo-content",
      name: "GEO Content",
      wsUrl: CLAUDE_WS,
      description:
        "Experience, Expertise, Authoritativeness and Trustworthiness, plus depth and freshness. Reports the Content E-E-A-T score.",
      instructions: geoBrief(
        "content quality specialist",
        "the geo-content subagent and the geo-content skill",
        "Content E-E-A-T",
      ),
    },
    {
      id: "geo-schema",
      name: "GEO Schema",
      wsUrl: CLAUDE_WS,
      description:
        "Schema.org markup: what is there, whether it validates, and what is missing. Reports the Schema score.",
      instructions: geoBrief(
        "structured data specialist",
        "the geo-schema subagent and the geo-schema skill",
        "Schema",
      ),
    },
  ] as MemberSpec[]
).map((member) => ({ ...member, model: GEO_MODEL, effort: GEO_EFFORT }));

export const MEMBERS: MemberSpec[] = [...SINGLE_MEMBERS, ...GEO_MEMBERS];

export interface TeamSpec {
  id: string;
  name: string;
  description: string;
  memberIds: string[];
  /** Added to the shared system prompt, for a team with a fixed job */
  instructions?: string;
  /** Gives the team the GEO scoring and report tools */
  geo?: boolean;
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
  {
    id: "geo-audit",
    name: "GEO Audit",
    description: "Five GEO specialists audit a site for AI search visibility",
    memberIds: GEO_MEMBERS.map((m) => m.id),
    geo: true,
    instructions: `## This team audits a website for GEO (Generative Engine Optimization)

The user gives you a URL. If they haven't, ask for one and do nothing else.

1. Send all five specialists their task in ONE message, so they audit at the same time. Give
   each the URL and any scope the user asked for. Do not audit anything yourself.
2. Collect the category scores they report: Citability and Brand Authority from AI Visibility,
   then Platform Optimization, Technical GEO, Content E-E-A-T and Schema.
3. Call geo_score with those six numbers. Never add up the weights yourself. If a specialist
   failed, score its category from whatever its teammates found, say in the report that the
   category is an estimate, and name the specialist that could not finish.
4. Write the report in this structure, using the notes each specialist filed:
   - Title, audit date, URL, business type, pages analyzed
   - Executive summary: the overall score and rating, the biggest strengths, the worst gaps
   - The score breakdown table exactly as geo_score returned it
   - Issues as Critical / High / Medium / Low, each with the page it affects and the fix
   - A prioritized action plan: what to do first, and what it should improve
5. Call save_report once with the whole report. Then tell the user the score, the rating, the
   two or three most valuable fixes, and where the report was saved.`,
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

export function systemPrompt(
  team: TeamSpec,
  members: MemberSpec[],
  // A model has no clock, and will otherwise date a report from its training data
  today = new Date().toISOString().slice(0, 10),
): string {
  const roster = members
    .map((m) => `- ${toolNameFor(m.id)}: ${m.name}. ${m.description}`)
    .join("\n");
  return `You lead a team of coding agents called "${team.name}". You do not edit the user's
repository yourself: your teammates do, each through its own tool.

Today's date is ${today}. Use it wherever a date is needed, and never guess one.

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
  paste a teammate's whole reply; summarize it.
${team.instructions ? `\n${team.instructions}` : ""}`;
}
