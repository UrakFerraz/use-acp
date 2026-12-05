-- The process guardian's settings (see demo/PROCESS-GUARDIAN-PLAN.md, backend/src/routes/guardian.ts).
--
-- One row, for every hub: the backend pushes it to any hub whose own settings differ, so a hub that
-- restarted (and came back with its defaults) is set again on the next look. No row until someone
-- saves settings: until then each hub keeps what it started with (GUARDIAN_* in its environment).
CREATE TABLE IF NOT EXISTS guardian_settings (
  id                  boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled             boolean NOT NULL,
  memory_limit_bytes  bigint NOT NULL CHECK (memory_limit_bytes >= 0),
  min_age_ms          bigint NOT NULL CHECK (min_age_ms >= 0),
  auto_kill           boolean NOT NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);
