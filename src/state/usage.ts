import type { Usage, UsageUpdate } from "@agentclientprotocol/sdk";

/**
 * How many per-turn usage rows to keep per session. The observability views only ever show a
 * recent window of them, and a long-lived session would otherwise grow this array forever.
 */
export const MAX_TURN_USAGES = 200;

/**
 * Fold a fresh `usage_update` into what the session already reported.
 *
 * Agents send `usage_update` from more than one place and they do not all carry the same
 * fields. claude-agent-acp has four emission sites and only the end-of-turn one includes
 * `cost` — the streaming, compaction and rate-limit ones omit it. Replacing the record
 * wholesale therefore made a session's cost appear when a turn ended and vanish again the
 * moment the next turn started streaming.
 *
 * `cost` is documented as cumulative for the session, so the last value that *was* reported
 * stays true until a newer one arrives. Everything else is point-in-time and is taken from
 * the new update as-is.
 */
export function mergeSessionUsage(
  previous: UsageUpdate | null | undefined,
  next: UsageUpdate,
): UsageUpdate {
  if (next.cost != null) return next;
  if (previous?.cost == null) return next;
  return { ...next, cost: previous.cost };
}

/** A token count we are willing to do arithmetic on. */
function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Check a `PromptResponse.usage` before it reaches the store.
 *
 * `usage_update` notifications are parsed by the SDK's zod schema, but nothing validates the
 * prompt response — `zPromptResponse` is never registered on the client path, so `usage`
 * arrives as raw JSON cast to the type. The field is also `@experimental` and may change
 * shape between SDK releases. Without this, one bad field spreads `NaN` through every total
 * the UI derives.
 *
 * Returns `null` when a required count is missing or unusable; an optional count that is
 * unusable is simply left off.
 */
export function sanitizeUsage(value: unknown): Usage | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;

  const totalTokens = count(raw.totalTokens);
  const inputTokens = count(raw.inputTokens);
  const outputTokens = count(raw.outputTokens);
  if (totalTokens === null || inputTokens === null || outputTokens === null) return null;

  const usage: Usage = { totalTokens, inputTokens, outputTokens };

  const thoughtTokens = count(raw.thoughtTokens);
  if (thoughtTokens !== null) usage.thoughtTokens = thoughtTokens;
  const cachedReadTokens = count(raw.cachedReadTokens);
  if (cachedReadTokens !== null) usage.cachedReadTokens = cachedReadTokens;
  const cachedWriteTokens = count(raw.cachedWriteTokens);
  if (cachedWriteTokens !== null) usage.cachedWriteTokens = cachedWriteTokens;

  return usage;
}
