import type {
  Implementation,
  SessionConfigOption,
  Usage,
  UsageUpdate,
} from "@agentclientprotocol/sdk";
import type { ConnectionUrl, SessionId, TurnTiming } from "./state/types.js";

/**
 * Something worth keeping about an agent's behaviour, handed to `onObservabilityRecord`.
 *
 * The library never stores or sends these: where they go is the app's call. Each carries enough to
 * segment by agent (`connectionUrl`, `agentInfo`), model and session without a lookup.
 */
export type ObservabilityRecord = TurnRecord | ContextRecord;

interface RecordBase {
  /** Unique across tabs and days, so a store can treat a retried record as a duplicate */
  id: string;
  sessionId: SessionId;
  connectionUrl: ConnectionUrl;
  occurredAt: number;
  /** The session's model when the record was made; null when the agent exposes no model option */
  model: string | null;
  /**
   * The session's thought level (its `thought_level` option) when the record was made; null when
   * the agent exposes none. Some agents fold effort into the model id instead.
   */
  effort: string | null;
  /** Who the agent said it was in `initialize`; null when it did not say */
  agentInfo: Implementation | null;
}

/**
 * One finished prompt turn. Timing is measured by the client so every agent has it; `usage` is
 * whatever the agent reported and is null for the many that report nothing.
 */
export interface TurnRecord extends RecordBase {
  kind: "turn";
  timing: TurnTiming;
  usage: Usage | null;
  /** The prompt response's `_meta`, where an agent can attach anything it likes */
  meta: Record<string, unknown> | null;
}

/** A change in a session's context window occupancy or cumulative cost. */
export interface ContextRecord extends RecordBase {
  kind: "context";
  usage: UsageUpdate;
  /** The turn in flight when the update arrived, else the last finished one; null before any */
  turnId: string | null;
}

/** The option that selects the model: by category, or by the conventional id when uncategorised. */
export function isModelOption(option: SessionConfigOption): boolean {
  return option.category === "model" || (!option.category && option.id === "model");
}

/** The session's current model, or null when it has no model option to read. */
export function currentModel(options: SessionConfigOption[] | null | undefined): string | null {
  const option = options?.find((o) => o.type === "select" && isModelOption(o));
  return option?.type === "select" ? option.currentValue : null;
}

/** The session's current thought level, or null when it has no `thought_level` option. */
export function currentEffort(options: SessionConfigOption[] | null | undefined): string | null {
  const option = options?.find((o) => o.type === "select" && o.category === "thought_level");
  return option?.type === "select" ? option.currentValue : null;
}

/**
 * A stable comparison key for a `usage_update`. Agents such as claude-agent-acp re-send the same
 * numbers from several places, and recording each repeat would bury the real changes.
 */
export function contextKey(usage: UsageUpdate): string {
  return [usage.used, usage.size, usage.cost?.amount ?? "", usage.cost?.currency ?? ""].join("|");
}
