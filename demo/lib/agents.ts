export interface AgentConfig {
  id: string;
  name: string;
  wsUrl: string;
  command: string;
  // Model ids ("provider/model") the demo lets this agent use; all models when omitted
  allowedModels?: string[];
}

export const AGENT_CONFIGS: [AgentConfig, ...AgentConfig[]] = [
  {
    id: "claude",
    name: "Claude Code ACP",
    wsUrl: "ws://localhost:3003/message",
    command: 'npx -y stdio-to-ws "npx @agentclientprotocol/claude-agent-acp" --port 3003',
  },
  {
    id: "gemini",
    name: "Gemini CLI ACP",
    wsUrl: "ws://localhost:3004/message",
    command: 'npx -y stdio-to-ws "npx @google/gemini-cli --experimental-acp" --port 3004',
  },
  {
    id: "codex",
    name: "Codex ACP",
    wsUrl: "ws://localhost:3005/message",
    command: 'npx -y stdio-to-ws "npx @zed-industries/codex-acp" --port 3005',
  },
  {
    id: "opencode",
    name: "OpenCode ACP",
    wsUrl: "ws://localhost:3006/message",
    command: 'npx -y stdio-to-ws "opencode acp" --port 3006',
    allowedModels: ["omniroute/omini-unlimited", "9router/9router-unlimited"],
  },
  {
    id: "custom",
    name: "Custom Agent",
    wsUrl: "ws://localhost:8000/message",
    command: "Your custom agent command here",
  },
];

// Sessions tracked by the demo; the agent process owns the real ones
export interface Session {
  id: string;
  agentId: string;
  agentName: string;
  // Set for sessions restored from the agent's session/list
  title?: string;
  createdAt: Date;
  lastActiveAt: Date;
}
