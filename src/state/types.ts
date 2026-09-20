import type {
  AgentCapabilities,
  SessionNotification,
  StopReason,
  Usage,
} from "@agentclientprotocol/sdk";

export type AgentId = string & { __brand: "AgentId" };
export type SessionId = string & { __brand: "SessionId" };
export type ConnectionUrl = string;

export interface ConnectionState {
  status: "disconnected" | "connecting" | "connected" | "error";
  error?: string;
  url?: string;
}

export interface Connection {
  url: string;
  state: ConnectionState;
  capabilities: AgentCapabilities | null;
}

export type NotificationEventData =
  | {
      type: "session_notification";
      data: SessionNotification;
    }
  | {
      type: "connection_change";
      data: ConnectionState;
    }
  | {
      type: "error";
      data: Error;
    };

export type NotificationEvent = {
  id: string;
  timestamp: number;
} & NotificationEventData;

export interface TurnUsage {
  id: string;
  timestamp: number;
  usage: Usage;
  stopReason?: StopReason | null;
}

/**
 * What a turn cost in time rather than tokens. Measured entirely on the client, so it is
 * available for every agent — including the ones that report no usage at all.
 */
export interface TurnTiming {
  id: string;
  startedAt: number;
  /** unset while the turn is still in flight */
  endedAt?: number;
  /** time from the prompt to the agent's first message chunk */
  firstChunkMs?: number;
  durationMs?: number;
  toolCalls: number;
  stopReason?: StopReason | null;
  /** set when the turn ended in an error instead of a stop reason */
  error?: string;
  /** the turn was still open when the next prompt was sent */
  interrupted?: boolean;
}
