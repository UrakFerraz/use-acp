/**
 * Failed logins per client: after `max` failures inside `windowMs`, that client waits until the
 * oldest of them leaves the window. A success clears its count. In memory: a restart forgets,
 * which only ever lets someone try again sooner, never locks the owner out for longer.
 */
export interface LoginLimiter {
  /** How long this client must still wait, in ms; 0 when it may try */
  retryAfterMs(client: string): number;
  fail(client: string): void;
  succeed(client: string): void;
}

export function createLoginLimiter(
  options: { max?: number; windowMs?: number; now?: () => number } = {},
): LoginLimiter {
  const max = options.max ?? 5;
  const windowMs = options.windowMs ?? 15 * 60_000;
  const now = options.now ?? Date.now;
  const failures = new Map<string, number[]>();

  const recent = (client: string): number[] => {
    const cutoff = now() - windowMs;
    const kept = (failures.get(client) ?? []).filter((at) => at > cutoff);
    if (kept.length > 0) failures.set(client, kept);
    else failures.delete(client);
    return kept;
  };

  return {
    retryAfterMs(client) {
      const kept = recent(client);
      if (kept.length < max) return 0;
      return (kept[kept.length - max] as number) + windowMs - now();
    },
    fail(client) {
      failures.set(client, [...recent(client), now()]);
    },
    succeed(client) {
      failures.delete(client);
    },
  };
}
