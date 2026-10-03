import type { Queryable } from "../../db.ts";
import type { ActivityBuffer } from "../../newio/activity-buffer.ts";
import type { NewioBus } from "../../newio/bus.ts";
import type { LiveStore } from "../../newio/live.ts";

/** What every Newio route needs */
export interface NewioContext {
  db: Queryable;
  bus: NewioBus;
  /** Where uploaded attachments are stored */
  mediaDir: string;
  /** Where uploaded avatar images are stored */
  avatarDir: string;
  /** What the connector last reported about running agents */
  live: LiveStore;
  /** What running agents did recently, for Peek */
  activity: ActivityBuffer;
  /** The secret the connector daemon presents, read on first use */
  daemonToken: () => string;
}

/** The audience key of an agent's Peek windows: its live state and activity, owner-only */
export function peekAudience(agentId: string): string {
  return `peek:${agentId}`;
}

/** A route param, which Express types loosely */
export function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}
