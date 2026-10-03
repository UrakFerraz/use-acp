/**
 * Newio's cron schedules (`schedule_cron`): recurring `every <N>s|m|h` or one-shot `at <ISO-8601>`.
 */
export type Schedule = { kind: "every"; ms: number } | { kind: "at"; at: Date };

/** Shortest recurrence, so a typo can't make an agent prompt itself in a tight loop */
export const MIN_INTERVAL_MS = 60_000;

export function parseSchedule(text: string): Schedule | { error: string } {
  const trimmed = text.trim();
  const every = /^every\s+(\d+)\s*(s|m|h)$/i.exec(trimmed);
  if (every) {
    const unit = { s: 1000, m: 60_000, h: 3_600_000 }[
      (every[2] ?? "m").toLowerCase() as "s" | "m" | "h"
    ];
    const ms = Number(every[1]) * unit;
    if (ms < MIN_INTERVAL_MS) return { error: "Recur at most once a minute" };
    return { kind: "every", ms };
  }
  const at = /^at\s+(.+)$/i.exec(trimmed);
  if (at?.[1]) {
    const date = new Date(at[1]);
    if (Number.isNaN(date.getTime())) return { error: `"${at[1]}" isn't an ISO-8601 time` };
    return { kind: "at", at: date };
  }
  return { error: 'Use "every <N>s|m|h" or "at <ISO-8601 time>"' };
}

/** When a schedule fires next after `from`; null once a one-shot has passed */
export function nextRun(schedule: Schedule, from: Date): Date | null {
  if (schedule.kind === "every") return new Date(from.getTime() + schedule.ms);
  return schedule.at.getTime() > from.getTime() ? schedule.at : null;
}
