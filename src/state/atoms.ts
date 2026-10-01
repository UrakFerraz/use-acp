import type {
  AgentCapabilities,
  SessionConfigOption,
  SessionModeId,
  SessionModeState,
  UsageUpdate,
} from "@agentclientprotocol/sdk";
import { create } from "zustand";
import { endTurn, noteActivity, startTurn, type TurnActivity, type TurnOutcome } from "./timing.js";
import type {
  Connection,
  ConnectionState,
  ConnectionUrl,
  NotificationEvent,
  NotificationEventData,
  SessionId,
  TurnTiming,
  TurnUsage,
} from "./types.js";
import { MAX_TURN_USAGES, mergeSessionUsage } from "./usage.js";

interface AcpState {
  // Multi-connection support
  connections: Record<ConnectionUrl, Connection>;
  activeConnectionUrl: ConnectionUrl | null;

  // Legacy single-connection interface (for backward compatibility)
  connectionState: ConnectionState;
  agentCapabilities: AgentCapabilities | null;

  // Session management
  activeSessionId: SessionId | null;
  notifications: Record<SessionId, NotificationEvent[]>;
  sessionModes: Record<SessionId, SessionModeState | null | undefined>;
  sessionConfigOptions: Record<SessionId, SessionConfigOption[] | null | undefined>;

  // Observability — context window + cost (from usage_update notifications)
  sessionUsage: Record<SessionId, UsageUpdate | null>;
  // Observability — per-turn token breakdown (from PromptResponse.usage)
  turnUsages: Record<SessionId, TurnUsage[]>;
  // Observability — per-turn latency, measured client-side for every agent
  turnTimings: Record<SessionId, TurnTiming[]>;

  // Connection management
  setConnection: (
    url: ConnectionUrl,
    state: ConnectionState,
    capabilities?: AgentCapabilities | null,
  ) => void;
  setActiveConnection: (url: ConnectionUrl | null) => void;
  removeConnection: (url: ConnectionUrl) => void;

  // Legacy methods (for backward compatibility)
  setConnectionState: (state: ConnectionState) => void;
  setAgentCapabilities: (capabilities: AgentCapabilities | null) => void;

  // Session methods
  setActiveSessionId: (sessionId: SessionId | null) => void;
  setActiveModeId: (sessionId: SessionId, modeId: SessionModeId | null | undefined) => void;
  setModeState: (sessionId: SessionId, modeState: SessionModeState | null | undefined) => void;
  setConfigOptions: (
    sessionId: SessionId,
    configOptions: SessionConfigOption[] | null | undefined,
  ) => void;
  addNotification: (notification: NotificationEventData, targetSessionId?: SessionId) => void;
  clearNotifications: (sessionId?: SessionId) => void;
  clearTimeline: (sessionId?: SessionId) => void;
  getActiveNotifications: () => NotificationEvent[];

  // Observability methods
  setSessionUsage: (sessionId: SessionId, usage: UsageUpdate) => void;
  /** `id` should be the turn's timing id, so one turn is one id across usage and timing */
  addTurnUsage: (sessionId: SessionId, turnUsage: Omit<TurnUsage, "id"> & { id?: string }) => void;
  /** `startedAt` is for a turn that began before this page did (see the hook's adoptTurn) */
  startTurnTiming: (sessionId: SessionId, startedAt?: number) => void;
  noteTurnActivity: (sessionId: SessionId, kind: TurnActivity) => void;
  endTurnTiming: (sessionId: SessionId, outcome: TurnOutcome) => void;
  clearUsageData: (sessionId?: SessionId) => void;

  // Getters
  getActiveConnection: () => Connection | null;
  getConnection: (url: ConnectionUrl) => Connection;
}

export const useAcpStore = create<AcpState>((set, get) => ({
  // Multi-connection state
  connections: {},
  activeConnectionUrl: null,

  // Legacy state
  connectionState: { status: "disconnected" },
  agentCapabilities: null,

  // Session state
  activeSessionId: null,
  notifications: {},
  sessionModes: {},
  sessionConfigOptions: {},
  sessionUsage: {},
  turnUsages: {},
  turnTimings: {},

  // Connection management
  setConnection: (
    url: ConnectionUrl,
    state: ConnectionState,
    capabilities?: AgentCapabilities | null,
  ) => {
    set((prev) => ({
      connections: {
        ...prev.connections,
        [url]: {
          url,
          state,
          capabilities: capabilities ?? prev.connections[url]?.capabilities ?? null,
        },
      },
      // Update legacy state if this is the active connection
      ...(prev.activeConnectionUrl === url && {
        connectionState: state,
        agentCapabilities: capabilities ?? prev.connections[url]?.capabilities ?? null,
      }),
    }));
  },

  setActiveConnection: (url: ConnectionUrl | null) => {
    set((prev) => {
      const activeConnection = url ? prev.connections[url] : null;
      return {
        activeConnectionUrl: url,
        connectionState: activeConnection?.state ?? { status: "disconnected" },
        agentCapabilities: activeConnection?.capabilities ?? null,
      };
    });
  },

  removeConnection: (url: ConnectionUrl) => {
    set((prev) => {
      const newConnections = { ...prev.connections };
      delete newConnections[url];
      const newActiveUrl = prev.activeConnectionUrl === url ? null : prev.activeConnectionUrl;
      const activeConnection = newActiveUrl ? newConnections[newActiveUrl] : null;
      return {
        connections: newConnections,
        activeConnectionUrl: newActiveUrl,
        connectionState: activeConnection?.state ?? { status: "disconnected" },
        agentCapabilities: activeConnection?.capabilities ?? null,
      };
    });
  },

  // Legacy methods (for backward compatibility)
  setConnectionState: (connectionState: ConnectionState) => {
    set({ connectionState });
    const { activeConnectionUrl } = get();
    if (activeConnectionUrl) {
      get().setConnection(activeConnectionUrl, connectionState);
    }
  },

  setAgentCapabilities: (agentCapabilities: AgentCapabilities | null) => {
    set({ agentCapabilities });
    const { activeConnectionUrl } = get();
    if (activeConnectionUrl) {
      get().setConnection(activeConnectionUrl, get().connectionState, agentCapabilities);
    }
  },

  setActiveSessionId: (sessionId: SessionId | null) => {
    set({ activeSessionId: sessionId });
  },

  setActiveModeId: (sessionId: SessionId, modeId: SessionModeId | null | undefined) => {
    set((prev) => {
      const prevMode = prev.sessionModes[sessionId];
      return {
        sessionModes: {
          ...prev.sessionModes,
          [sessionId]: { ...prevMode, currentModeId: modeId },
        },
      };
    });
  },

  setModeState: (sessionId: SessionId, modeState: SessionModeState | null | undefined) => {
    set((prev) => {
      return {
        sessionModes: { ...prev.sessionModes, [sessionId]: modeState },
      };
    });
  },

  setConfigOptions: (
    sessionId: SessionId,
    configOptions: SessionConfigOption[] | null | undefined,
  ) => {
    set((prev) => ({
      sessionConfigOptions: { ...prev.sessionConfigOptions, [sessionId]: configOptions },
    }));
  },

  addNotification: (notification: NotificationEventData, targetSessionId?: SessionId) => {
    const current = get().notifications;

    // We prefer using the sessionId from the notification itself, because it may not be the same as the activeSessionId.
    let sessionId: SessionId | null;
    if (notification.type === "session_notification" && notification.data?.sessionId) {
      sessionId = notification.data.sessionId as SessionId;
    } else if (targetSessionId) {
      sessionId = targetSessionId;
    } else {
      sessionId = get().activeSessionId;
    }

    if (!sessionId) {
      return;
    }
    const newNotification: NotificationEvent = {
      ...notification,
      id: `${Date.now()}-${Math.random()}`,
      timestamp: Date.now(),
    };

    const sessionNotifications = current[sessionId] || [];
    const updated = {
      ...current,
      [sessionId]: [...sessionNotifications, newNotification],
    };
    set({ notifications: updated });
  },

  clearTimeline: (sessionId?: SessionId) => {
    if (sessionId) {
      const current = get().notifications;
      const updated = { ...current };
      delete updated[sessionId];
      set({ notifications: updated });
    } else {
      set({ notifications: {} });
    }
  },

  // Clearing a chat clears its telemetry with it: the token and cost history describes the
  // very turns being thrown away, and leaving it behind made the observability views report
  // figures with no conversation to explain them.
  clearNotifications: (sessionId?: SessionId) => {
    get().clearTimeline(sessionId);
    get().clearUsageData(sessionId);
  },

  getActiveNotifications: () => {
    const { activeSessionId, notifications } = get();
    return activeSessionId ? notifications[activeSessionId] || [] : [];
  },

  // Observability methods
  setSessionUsage: (sessionId, usage) => {
    set((prev) => ({
      sessionUsage: {
        ...prev.sessionUsage,
        [sessionId]: mergeSessionUsage(prev.sessionUsage[sessionId], usage),
      },
    }));
  },

  addTurnUsage: (sessionId, turnUsage) => {
    // Two turns can be recorded in the same millisecond, so the timestamp is not identity.
    const withId: TurnUsage = {
      ...turnUsage,
      id: turnUsage.id ?? `${Date.now()}-${Math.random()}`,
    };
    set((prev) => ({
      turnUsages: {
        ...prev.turnUsages,
        [sessionId]: [...(prev.turnUsages[sessionId] || []), withId].slice(-MAX_TURN_USAGES),
      },
    }));
  },

  startTurnTiming: (sessionId, startedAt) => {
    set((prev) => ({
      turnTimings: {
        ...prev.turnTimings,
        [sessionId]: startTurn(
          prev.turnTimings[sessionId] || [],
          // This id becomes a database key shared by every tab, so it has to be unique
          // across them, which a timestamp and Math.random() only usually is
          crypto.randomUUID(),
          startedAt ?? Date.now(),
        ),
      },
    }));
  },

  noteTurnActivity: (sessionId, kind) => {
    set((prev) => {
      const current = prev.turnTimings[sessionId] || [];
      const next = noteActivity(current, kind, Date.now());
      // noteActivity returns the same array when there is nothing to record — every chunk
      // after the first lands here, so skipping the set keeps streaming from re-rendering.
      if (next === current) return {};
      return { turnTimings: { ...prev.turnTimings, [sessionId]: next } };
    });
  },

  endTurnTiming: (sessionId, outcome) => {
    set((prev) => {
      const current = prev.turnTimings[sessionId] || [];
      const next = endTurn(current, outcome, Date.now());
      if (next === current) return {};
      return { turnTimings: { ...prev.turnTimings, [sessionId]: next } };
    });
  },

  clearUsageData: (sessionId) => {
    if (sessionId) {
      set((prev) => {
        const su = { ...prev.sessionUsage };
        const tu = { ...prev.turnUsages };
        const tt = { ...prev.turnTimings };
        delete su[sessionId];
        delete tu[sessionId];
        delete tt[sessionId];
        return { sessionUsage: su, turnUsages: tu, turnTimings: tt };
      });
    } else {
      set({ sessionUsage: {}, turnUsages: {}, turnTimings: {} });
    }
  },

  // Getters
  getActiveConnection: () => {
    const { activeConnectionUrl, connections } = get();
    return activeConnectionUrl ? connections[activeConnectionUrl] || null : null;
  },

  getConnection: (url: string) => {
    const { connections } = get();
    return connections[url] || { url, state: { status: "disconnected" }, capabilities: null };
  },
}));
