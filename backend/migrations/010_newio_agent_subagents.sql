-- Whether an agent's sessions may start sub-agents: its own call, never, or as a team that the
-- connector sets up, on its own model and effort when given
ALTER TABLE newio_agent_runtimes ADD COLUMN IF NOT EXISTS subagents text NOT NULL DEFAULT 'agent'
  CHECK (subagents IN ('agent', 'off', 'team'));
ALTER TABLE newio_agent_runtimes ADD COLUMN IF NOT EXISTS team_model text;
ALTER TABLE newio_agent_runtimes ADD COLUMN IF NOT EXISTS team_effort text;
