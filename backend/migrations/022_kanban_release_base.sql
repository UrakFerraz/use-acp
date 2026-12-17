-- Kanban: production's branch before a card's release, which "Reverter" moves it back to. It can be
-- ahead of release_from (the tag that was running): commits pushed to production but never
-- deployed on their own stay when the release is undone. Additive only.

ALTER TABLE kanban_cards
  ADD COLUMN IF NOT EXISTS release_base text;
