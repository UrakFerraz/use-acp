-- What an agent is for (developer, reviewer, coordinator, ...): free text, part of its profile
ALTER TABLE newio_accounts ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT '';
