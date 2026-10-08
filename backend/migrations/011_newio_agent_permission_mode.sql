-- The permission mode an owner sets for an agent: every session of it opens in it
ALTER TABLE newio_agent_runtimes ADD COLUMN IF NOT EXISTS permission_mode text;
-- The mode an owner picked for one conversation's session; `mode` stays the one it was last in
ALTER TABLE newio_sessions ADD COLUMN IF NOT EXISTS pick_mode text;
