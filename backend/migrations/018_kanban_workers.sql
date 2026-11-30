-- Kanban workers' heartbeats (see backend/src/kanban/rules.ts, expireTransition).
--
-- Every call a worker makes to /api/kanban/worker/* stamps `last_seen`; its loop calls
-- /worker/cancels every 2 s, idle or not. A card held (choosing, running, cancelling) by a worker
-- that stopped calling -- the machine rebooted, the process was killed -- would otherwise stay held
-- until a worker with the same id started again. The backend's sweep ends such a card instead.
CREATE TABLE IF NOT EXISTS kanban_workers (
  worker_id  text PRIMARY KEY,
  last_seen  timestamptz NOT NULL
);
