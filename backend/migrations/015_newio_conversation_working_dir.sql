-- Where a group's or Work Session's agents work; unset leaves each agent in its own folder
ALTER TABLE newio_conversations ADD COLUMN IF NOT EXISTS working_dir text;
