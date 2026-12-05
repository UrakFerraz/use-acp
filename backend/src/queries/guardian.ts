import type { Queryable } from "../db.ts";
import type { GuardianSettings } from "../guardian/contract.ts";

interface SettingsRow {
  enabled: boolean;
  // bigint columns come back from pg as strings
  memory_limit_bytes: string;
  min_age_ms: string;
  auto_kill: boolean;
}

const fromRow = (row: SettingsRow): GuardianSettings => ({
  enabled: row.enabled,
  memoryLimitBytes: Number(row.memory_limit_bytes),
  minAgeMs: Number(row.min_age_ms),
  autoKill: row.auto_kill,
});

/** The saved settings, or null when nobody has saved any yet. */
export async function getGuardianSettings(db: Queryable): Promise<GuardianSettings | null> {
  const { rows } = await db.query(
    "SELECT enabled, memory_limit_bytes, min_age_ms, auto_kill FROM guardian_settings WHERE id",
  );
  const row = rows[0] as SettingsRow | undefined;
  return row ? fromRow(row) : null;
}

export async function saveGuardianSettings(
  db: Queryable,
  settings: GuardianSettings,
): Promise<GuardianSettings> {
  const { rows } = await db.query(
    `INSERT INTO guardian_settings (id, enabled, memory_limit_bytes, min_age_ms, auto_kill)
     VALUES (true, $1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       memory_limit_bytes = EXCLUDED.memory_limit_bytes,
       min_age_ms = EXCLUDED.min_age_ms,
       auto_kill = EXCLUDED.auto_kill,
       updated_at = now()
     RETURNING enabled, memory_limit_bytes, min_age_ms, auto_kill`,
    [settings.enabled, settings.memoryLimitBytes, settings.minAgeMs, settings.autoKill],
  );
  return fromRow(rows[0] as SettingsRow);
}
