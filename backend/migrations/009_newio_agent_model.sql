-- The model and reasoning effort an owner sets for an agent: every session of it runs on them
ALTER TABLE newio_agent_runtimes ADD COLUMN IF NOT EXISTS model text;
ALTER TABLE newio_agent_runtimes ADD COLUMN IF NOT EXISTS effort text;
-- The models and effort levels the agent's program last offered, for the Runtime tab's lists
ALTER TABLE newio_agent_runtimes ADD COLUMN IF NOT EXISTS config_options jsonb;
-- The model an owner picked for one conversation's session; `model` stays what it last ran on
ALTER TABLE newio_sessions ADD COLUMN IF NOT EXISTS pick_model text;
