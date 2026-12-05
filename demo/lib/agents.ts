export interface AgentConfig {
  id: string;
  name: string;
  wsUrl: string;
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

export const AGENT_CONFIGS: [AgentConfig, ...AgentConfig[]] = [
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
    id: "opencode",
    name: "OpenCode",
    wsUrl: "ws://localhost:3006/message",
    // REA's MCP server (207 tools, ~200k tokens of definitions) is off for this OpenCode only:
    // with it no request fits the 128k models behind omniroute/omini-unlimited. The global
    // config keeps it, so Newio's OpenCode agents still have REA.
    command: `OPENCODE_CONFIG_CONTENT='{"mcp":{"rea":{"enabled":false}}}' node demo/hub/cli.ts --port 3006 -- opencode acp`,
    allowedModels: ["omniroute/omini-unlimited", "9router/9router-unlimited"],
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
