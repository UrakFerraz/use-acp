-- Kanban: a card's launchpad branch and its release (see demo/LAUNCHPAD-PROD-PLAN.md, stage 6).
-- A run that pushed an aos/* branch records it; "Aprovar e publicar" queues lp_release for that
-- branch and records what went live; "Reverter" queues lp_revert for it. Additive only.

ALTER TABLE kanban_cards
  -- the launchpad branch the card's work was pushed to (aos/card-...)
  ADD COLUMN IF NOT EXISTS branch        text,
  -- the ADW this run must be, set by the release and revert actions (skips the chooser)
  ADD COLUMN IF NOT EXISTS run_adw       text,
  -- what lp_release put in production: the sha running, the one before it, the site
  ADD COLUMN IF NOT EXISTS release_sha   text,
  ADD COLUMN IF NOT EXISTS release_from  text,
  ADD COLUMN IF NOT EXISTS release_url   text,
  ADD COLUMN IF NOT EXISTS released_at   timestamptz,
  -- when lp_revert undid that release (null while it is live)
  ADD COLUMN IF NOT EXISTS reverted_at   timestamptz;
