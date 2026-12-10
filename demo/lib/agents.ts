import { DEPLOYMENT, type Deployment } from "./deployment.ts";

export interface AgentConfig {
  id: string;
  name: string;
  /** Where the browser connects. Deployed behind one origin this is wss://<host>/acp/<id>/message */
  wsUrl: string;
  /** The hub's port on the machine it runs on; the guardian names hubs by it. From wsUrl if unset */
  hubPort?: number;
  command: string;
  // Model ids ("provider/model") the demo lets this agent use; all models when omitted
  allowedModels?: string[];
  // Effort levels are sent as model id suffixes (model-low/-medium/-high)
  effortInModelId?: boolean;
  // Shown in place of the model and effort controls, for an agent with none of its own to pick
  modelSettingsNote?: string;
  // Shown under the folder field, when the folder means more than where the agent works
  workspaceNote?: string;
}

/** Every agent the demo knows, each on its hub's localhost URL: what Node processes connect to */
export const LOCAL_AGENT_CONFIGS: [AgentConfig, ...AgentConfig[]] = [
  {
    id: "claude",
    name: "Claude Code",
    wsUrl: "ws://localhost:3003/message",
    command: "node demo/hub/cli.ts --port 3003 -- npx @agentclientprotocol/claude-agent-acp",
  },
  // {
  //   id: "gemini",
  //   name: "Gemini CLI ACP",
  //   wsUrl: "ws://localhost:3004/message",
  //   command: 'node demo/hub/cli.ts --port 3004 -- npx @google/gemini-cli --experimental-acp',
  // },
  {
    id: "codex",
    name: "Codex",
    wsUrl: "ws://localhost:3005/message",
    command: "node demo/hub/cli.ts --port 3005 -- npx @agentclientprotocol/codex-acp@1.13.0",
  },
  {
    id: "agy",
    name: "Antigravity",
    wsUrl: "ws://localhost:3007/message",
    // Run from the repo root; agy works in --workspace (see demo/agy-acp)
    command: "node demo/hub/cli.ts --port 3007 -- node demo/agy-acp/index.ts --workspace $PWD",
    effortInModelId: true,
  },
  {
    id: "teams",
    name: "Agents Teams",
    wsUrl: "ws://localhost:3008/message",
    // A LangChain deep agent that delegates to the agents above; run from the repo root
    command:
      "node demo/hub/cli.ts --port 3008 --guard agents-teams -- node demo/teams-acp/index.ts --workspace $PWD",
    // It reports only which team runs; its models are set elsewhere (demo/teams-acp/config.ts)
    modelSettingsNote:
      "A team has no model to pick here. The supervisor's is set where the team is launched (TEAMS_MODEL), and each member runs on its own agent.",
    // --workspace is where its state lives (demo/teams-acp, #stateRoot), not where it works
    workspaceNote:
      "Where the team and its members work. Its notes and session history stay in the folder it was launched from.",
  },
  {
    id: "software-factory",
    name: "Software Factory",
    wsUrl: "ws://localhost:3009/message",
    // Runs the twelve ADWs against the agents above; run from the repo root
    command:
      "node demo/hub/cli.ts --port 3009 --guard software-factory -- node demo/software-factory-acp/index.ts --workspace $PWD",
    modelSettingsNote: "Each agent runs on its own ACP agent; pick the ADW and config below.",
    workspaceNote: "The repository the factory plans, builds and commits in.",
  },
  {
    id: "custom",
    name: "Custom Harness",
    wsUrl: "ws://localhost:8000/message",
    command: "Your custom agent command here",
  },
];

/** The port in a hub URL (ws://localhost:3003/message → 3003), or null when it has none */
export function portOf(url: string): number | null {
  try {
    const port = Number(new URL(url).port);
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

/** The hub's own port: set by deployedAgents, else read from the localhost URL */
export function hubPortOf(agent: Pick<AgentConfig, "wsUrl" | "hubPort">): number | null {
  return agent.hubPort ?? portOf(agent.wsUrl);
}

/**
 * The agents as a deployment offers them: only the ones it names (all when it names none, or none
 * it knows), and, behind one origin, each at wss://<page host><hubBase>/<id>/message, the path the
 * gateway sends on to that hub. The custom agent keeps the URL the user types.
 */
export function deployedAgents(
  agents: [AgentConfig, ...AgentConfig[]],
  deployment: Deployment,
  page?: { protocol: string; host: string },
): [AgentConfig, ...AgentConfig[]] {
  const wanted = new Set(deployment.agentIds);
  const offered = wanted.size > 0 ? agents.filter((a) => wanted.has(a.id)) : agents;
  const [first, ...rest] = (offered.length > 0 ? offered : agents).map((agent) => {
    const hubPort = hubPortOf(agent) ?? undefined;
    if (!deployment.hubBase || !page || agent.id === "custom") return { ...agent, hubPort };
    const scheme = page.protocol === "https:" ? "wss" : "ws";
    return {
      ...agent,
      hubPort,
      wsUrl: `${scheme}://${page.host}${deployment.hubBase}/${agent.id}/message`,
    };
  });
  return [first as AgentConfig, ...rest];
}

/** The agents this page offers. On Node (no deployment, no page) they are LOCAL_AGENT_CONFIGS */
export const AGENT_CONFIGS: [AgentConfig, ...AgentConfig[]] = deployedAgents(
  LOCAL_AGENT_CONFIGS,
  DEPLOYMENT,
  typeof location === "undefined" ? undefined : location,
);

// Sessions tracked by the demo; the agent process owns the real ones
export interface Session {
  id: string;
  agentId: string;
  agentName: string;
  // The folder the session works in. Resuming it must send this, not whatever folder is selected
  // now: the spec says a loaded session's cwd has to match the one it was created with.
  cwd?: string;
  // Set for sessions restored from the agent's session/list
  title?: string;
  createdAt: Date;
  lastActiveAt: Date;
}
