-- Factory runs' heartbeats (see backend/src/queries/factory.ts, sweepStaleRuns).
--
-- Only the factory process ever ends a run. When it dies hard (reboot, SIGKILL, the hub killed
-- it) the row read `running` forever. Every ingest batch now stamps `heartbeat_at` on the runs it
-- touches, and the tracer re-sends a running run's row every 15 s even when nothing else happens,
-- so the backend's sweep can fail a run whose process went silent.
ALTER TABLE factory_runs ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz;
