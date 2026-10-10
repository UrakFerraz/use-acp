-- Whether an owner lets an agent convene its other agents: a coordinator may put them into groups
ALTER TABLE newio_agent_runtimes ADD COLUMN IF NOT EXISTS coordinator boolean NOT NULL DEFAULT false;
