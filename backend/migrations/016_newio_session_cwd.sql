-- The folder a stored session was opened in, so it is only resumed there
ALTER TABLE newio_sessions ADD COLUMN IF NOT EXISTS cwd text;
