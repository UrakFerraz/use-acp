-- Kanban: task cards that start Software Factory runs (see demo/KANBAN-PLAN.md). The board lives
-- here; a worker daemon (demo/kanban-worker) claims cards moved to In Progress, picks an ADW and
-- runs it on the factory hub, reporting each step back through /api/kanban/worker.
--
-- Rules every query relies on:
--
--   1. No foreign keys, same as the other tables: backend/src/routes/kanban.ts keeps the rows
--      consistent.
--   2. `run_state` says where a card's factory run is. Only `choosing`, `running` and `cancelling`
--      hold the card's folder; a folder runs one card at a time, oldest `requested_at` first.
--   3. `position` orders cards inside a column. It is a float, so a card dropped between two others
--      takes the midpoint and nothing else is renumbered.

CREATE TABLE IF NOT EXISTS kanban_cards (
  id             text PRIMARY KEY,
  title          text NOT NULL,
  description    text NOT NULL DEFAULT '',
  priority       text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  due_date       date,
  labels         text[] NOT NULL DEFAULT '{}',
  -- absolute path the factory session opens in
  folder         text NOT NULL,
  column_id      text NOT NULL DEFAULT 'backlog'
                 CHECK (column_id IN ('backlog', 'in_progress', 'review', 'done')),
  position       double precision NOT NULL,
  -- an ADW the card asks for, which skips the chooser; null lets the chooser pick
  adw_override   text,
  -- the factory roster preset (claude, sssf, frontier, workspace)
  config_id      text NOT NULL DEFAULT 'claude',
  run_state      text NOT NULL DEFAULT 'idle'
                 CHECK (run_state IN ('idle', 'pending', 'choosing', 'queued', 'running',
                                      'succeeded', 'failed', 'cancelling', 'cancelled')),
  chosen_adw     text,
  choice_reason  text,
  acp_session_id text,
  adw_run_id     text,
  error          text,
  claimed_by     text,
  claimed_at     timestamptz,
  -- when the card last entered In Progress: the folder queue's order
  requested_at   timestamptz,
  -- a queued card (its folder was busy outside the board) is not claimed again before this
  retry_at       timestamptz,
  started_at     timestamptz,
  finished_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kanban_cards_column ON kanban_cards (column_id, position);
CREATE INDEX IF NOT EXISTS kanban_cards_run ON kanban_cards (run_state, folder);

CREATE TABLE IF NOT EXISTS kanban_card_activity (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  card_id  text NOT NULL,
  at       timestamptz NOT NULL DEFAULT now(),
  kind     text NOT NULL,
  text     text NOT NULL
);

CREATE INDEX IF NOT EXISTS kanban_card_activity_card ON kanban_card_activity (card_id, id);
