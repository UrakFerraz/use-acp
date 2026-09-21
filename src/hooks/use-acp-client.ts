import {
  type Agent,
  type AgentCapabilities,
  type AvailableCommand,
  ClientSideConnection,
  type McpServer,
  ndJsonStream,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionModeState,
  type SessionNotification,
  type UsageUpdate,
} from "@agentclientprotocol/sdk";
import { useEffect, useRef, useState } from "react";
import {
  AcpClient,
  type AcpClientOptions,
  type IdentifiedPermissionRequest,
  ListeningAgent,
} from "../client/acp-client.js";
import { MultiWebSocketManager } from "../connection/websocket-manager.js";
import { useAcpStore } from "../state/atoms.js";
import type {
  ConnectionState,
  ConnectionUrl,
  NotificationEvent,
  SessionId,
  TurnTiming,
  TurnUsage,
} from "../state/types.js";
import { sanitizeUsage } from "../state/usage.js";
import { useEventCallback } from "./use-event-callback.js";

export interface UseAcpClientOptions {
  // Connection management
  wsUrl: string;
  autoConnect?: boolean;
  reconnectAttempts?: number;
  reconnectDelay?: number;
  /**
   * Keep connections to other agent URLs alive in the background when switching agents.
   *
   * Note on resource cost: with a process-per-connection bridge (such as
   * stdio-to-ws), every kept URL maintains a live agent process in the background.
   *
   * @default false
   */
  keepAlive?: boolean;

  // Client options
  clientOptions?: Partial<AcpClientOptions>;

  // Session management
  initialSessionId?: string | null;
  sessionParams?: {
    cwd?: string;
    mcpServers?: McpServer[];
  };
}

export interface UseAcpClientReturn {
  // Connection management
  connect: () => Promise<void>;
  disconnect: (url?: ConnectionUrl) => void;
  connectionState: ConnectionState;

  // Multi-connection / keep-alive
  liveConnectionUrls: ConnectionUrl[];
  pendingPermissionUrls: ConnectionUrl[];

  // State management
  activeSessionId: SessionId | null;
  setActiveSessionId: (sessionId: SessionId | null) => void;
  notifications: NotificationEvent[];
  clearNotifications: (sessionId?: SessionId) => void;
  clearTimeline: (sessionId?: SessionId) => void;
  isSessionLoading: boolean;

  // Permission handling
  pendingPermission: IdentifiedPermissionRequest | null;
  resolvePermission: (response: RequestPermissionResponse) => void;
  rejectPermission: (error: Error) => void;

  // ACP connection
  agent: Agent | null;
  agentCapabilities: AgentCapabilities | null;

  // Slash commands support
  availableCommands: AvailableCommand[];

  // Session modes
  sessionMode: SessionModeState | null | undefined;

  // Session config options (model, thought level, ...) of the active session
  sessionConfigOptions: SessionConfigOption[] | null | undefined;

  // Observability
  sessionUsage: UsageUpdate | null;
  turnUsages: TurnUsage[];
  turnTimings: TurnTiming[];
}

interface LiveConnection {
  agent: ListeningAgent;
  client: AcpClient;
  pendingPermission: IdentifiedPermissionRequest | null;
  availableCommands: AvailableCommand[];
  lastSessionId: SessionId | null; // restored when the user switches back
  promptingSessions: Set<SessionId>; // turns in flight on this connection
}

export function useAcpClient(options: UseAcpClientOptions): UseAcpClientReturn {
  const {
    wsUrl,
    autoConnect = true,
    reconnectAttempts = 3,
    reconnectDelay = 2000,
    keepAlive = false,
    clientOptions = {},
  } = options;

  const {
    getConnection,
    notifications,
    activeSessionId,
    agentCapabilities,
    sessionModes,
    sessionConfigOptions,
    sessionUsage,
    turnUsages,
    setActiveModeId,
    setModeState,
    setConfigOptions,
    setActiveSessionId,
    setConnection,
    setActiveConnection,
    addNotification,
    clearNotifications,
    clearTimeline,
    setSessionUsage,
    addTurnUsage,
    clearUsageData,
    turnTimings,
    startTurnTiming,
    noteTurnActivity,
    endTurnTiming,
  } = useAcpStore();

  // State
  const [pendingPermission, setPendingPermission] = useState<IdentifiedPermissionRequest | null>(
    null,
  );
  const [agent, setAgent] = useState<Agent | null>(null);
  const [isSessionLoading, setIsSessionLoading] = useState(false);
  const [availableCommands, setAvailableCommands] = useState<AvailableCommand[]>([]);
  const [liveConnectionUrls, setLiveConnectionUrls] = useState<ConnectionUrl[]>([]);
  const [pendingPermissionUrls, setPendingPermissionUrls] = useState<ConnectionUrl[]>([]);

  // Refs
  const multiWsManagerRef = useRef<MultiWebSocketManager | null>(null);
  const connectionsRef = useRef<Map<ConnectionUrl, LiveConnection>>(new Map());
  const connectingUrls = useRef<Set<ConnectionUrl>>(new Set());
  const prevWsUrlRef = useRef<ConnectionUrl | null>(null);
  const wsUrlRef = useRef<ConnectionUrl>(wsUrl);
  wsUrlRef.current = wsUrl;

  const syncPendingUrls = useEventCallback(() => {
    const urls: ConnectionUrl[] = [];
    for (const [url, conn] of connectionsRef.current.entries()) {
      if (conn.pendingPermission !== null) {
        urls.push(url);
      }
    }
    setPendingPermissionUrls(urls);
  });

  const dropConnectionEntry = useEventCallback((targetUrl: ConnectionUrl, reason?: string) => {
    const entry = connectionsRef.current.get(targetUrl);
    if (!entry) return;

    if (entry.pendingPermission) {
      const permissionId = entry.pendingPermission.deferredId;
      entry.pendingPermission = null;
      entry.client.rejectPermission(
        permissionId,
        new Error(reason ?? "Connection to the agent closed"),
      );
    }

    for (const sessionId of entry.promptingSessions) {
      endTurnTiming(sessionId, { error: reason ?? "Connection to the agent closed" });
    }
    entry.promptingSessions.clear();

    connectionsRef.current.delete(targetUrl);
    setLiveConnectionUrls(Array.from(connectionsRef.current.keys()));
    syncPendingUrls();

    if (targetUrl === wsUrlRef.current) {
      setAgent(null);
      setPendingPermission(null);
      setAvailableCommands([]);
    }
  });

  // Handlers
  const handleConnectionStateChange = useEventCallback(
    (state: ConnectionState, url: ConnectionUrl) => {
      setConnection(url, state);
      const entry = connectionsRef.current.get(url);
      const targetSessionId = entry?.lastSessionId ?? null;
      if (targetSessionId) {
        addNotification(
          {
            type: "connection_change",
            data: state,
          },
          targetSessionId,
        );
      }
      if (state.status === "disconnected") {
        dropConnectionEntry(url, state.error ?? "Connection to the agent closed");
      }
    },
  );

  const handleError = useEventCallback((error: Error, url: ConnectionUrl) => {
    const entry = connectionsRef.current.get(url);
    const targetSessionId = entry?.lastSessionId ?? null;
    if (targetSessionId) {
      addNotification(
        {
          type: "error",
          data: error,
        },
        targetSessionId,
      );
    }
  });

  const handleSessionNotification = useEventCallback(
    (notification: SessionNotification, targetUrl: ConnectionUrl) => {
      addNotification({
        type: "session_notification",
        data: notification,
      });

      const entry = connectionsRef.current.get(targetUrl);

      // Handle available commands updates
      if (notification.update.sessionUpdate === "available_commands_update") {
        if (entry) {
          entry.availableCommands = notification.update.availableCommands;
        }
        if (targetUrl === wsUrlRef.current) {
          setAvailableCommands(notification.update.availableCommands);
        }
      }

      // The agent always sends the full set of config options
      if (notification.update.sessionUpdate === "config_option_update") {
        setConfigOptions(notification.sessionId as SessionId, notification.update.configOptions);
      }

      // Track context window and cost updates
      if (notification.update.sessionUpdate === "usage_update") {
        setSessionUsage(notification.sessionId as SessionId, notification.update);
      }

      // Time the turn from what every agent sends, whether or not it reports any tokens
      if (notification.update.sessionUpdate === "agent_message_chunk") {
        noteTurnActivity(notification.sessionId as SessionId, "chunk");
      }
      if (notification.update.sessionUpdate === "tool_call") {
        noteTurnActivity(notification.sessionId as SessionId, "tool_call");
      }
    },
  );

  const connect = useEventCallback(async () => {
    const targetUrl = wsUrl;

    // If targetUrl already has a live entry, restore state and return
    const existing = connectionsRef.current.get(targetUrl);
    if (existing) {
      setActiveConnection(targetUrl);
      setAgent(existing.agent);
      setAvailableCommands(existing.availableCommands);
      setPendingPermission(existing.pendingPermission);
      setActiveSessionId(existing.lastSessionId);
      return;
    }

    // If already connecting to this URL, don't start a second connection
    if (connectingUrls.current.has(targetUrl)) return;

    if (!multiWsManagerRef.current) {
      multiWsManagerRef.current = new MultiWebSocketManager({
        onConnectionStateChange: handleConnectionStateChange,
        onError: handleError,
        reconnectAttempts: reconnectAttempts,
        reconnectDelay: reconnectDelay,
      });
    }

    const manager = multiWsManagerRef.current;
    setActiveConnection(targetUrl);
    connectingUrls.current.add(targetUrl);

    let streams: Awaited<ReturnType<MultiWebSocketManager["connect"]>>;
    try {
      streams = await manager.connect(targetUrl);
    } catch (err) {
      connectingUrls.current.delete(targetUrl);
      throw err;
    }

    // Torn down while connecting (e.g. disconnected or unmounted)
    if (!connectingUrls.current.has(targetUrl) || multiWsManagerRef.current !== manager) {
      return;
    }
    connectingUrls.current.delete(targetUrl);

    // Double check that an entry wasn't created while awaiting
    const live = connectionsRef.current.get(targetUrl);
    if (live) {
      if (targetUrl === wsUrlRef.current) {
        setActiveConnection(targetUrl);
        setAgent(live.agent);
        setAvailableCommands(live.availableCommands);
        setPendingPermission(live.pendingPermission);
        setActiveSessionId(live.lastSessionId);
      }
      return;
    }

    const entry: LiveConnection = {
      agent: null as unknown as ListeningAgent,
      client: null as unknown as AcpClient,
      pendingPermission: null,
      availableCommands: [],
      lastSessionId: null,
      promptingSessions: new Set<SessionId>(),
    };

    const agent = new ClientSideConnection(
      (rawAgent) => {
        const acpClient = new AcpClient(rawAgent, {
          ...clientOptions,
          onRequestPermission: (params) => {
            clientOptions?.onRequestPermission?.(params);
            entry.pendingPermission = params;
            syncPendingUrls();
            if (targetUrl === wsUrlRef.current) {
              setPendingPermission(params);
            }
          },
          onSessionNotification: (notification) => {
            clientOptions?.onSessionNotification?.(notification);
            handleSessionNotification(notification, targetUrl);
          },
          onRpcError: (error) => {
            clientOptions?.onRpcError?.(error);
            handleError(error, targetUrl);
          },
        });
        entry.client = acpClient;
        return acpClient;
      },
      ndJsonStream(streams.writable, streams.readable as ReadableStream<Uint8Array>),
    );

    const listeningAgent = new ListeningAgent(agent, {
      on_initialize_response: (response) => {
        const capabilities = response.agentCapabilities;
        console.log("[acp] Agent capabilities", capabilities);
        const connectionState = getConnection(targetUrl);
        setConnection(targetUrl, connectionState.state, capabilities);
      },
      on_newSession_response: (response) => {
        console.log("[acp] New session created", response);
        const sessionId = response.sessionId as SessionId;
        entry.lastSessionId = sessionId;
        if (targetUrl === wsUrlRef.current) {
          setActiveSessionId(sessionId);
        }
        setModeState(sessionId, response.modes);
        setConfigOptions(sessionId, response.configOptions);
      },
      on_loadSession_response: (response, params) => {
        console.log("[acp] Session resumed", params);
        const sessionId = params.sessionId as SessionId;
        entry.lastSessionId = sessionId;
        if (targetUrl === wsUrlRef.current) {
          setActiveSessionId(sessionId);
        }
        setModeState(sessionId, response?.modes);
        setConfigOptions(sessionId, response?.configOptions);
      },
      on_prompt_start: (params) => {
        const sessionId = params.sessionId as SessionId;
        entry.lastSessionId = sessionId;
        entry.promptingSessions.add(sessionId);
        startTurnTiming(sessionId);
        for (const prompt of params.prompt) {
          addNotification({
            type: "session_notification",
            data: {
              sessionId: params.sessionId,
              update: {
                sessionUpdate: "user_message_chunk",
                content: prompt,
              },
            },
          });
        }
      },
      on_setSessionMode_start: (params) => {
        console.log("[acp] Session mode set", params);
        const sessionId = params.sessionId as SessionId;
        setActiveModeId(sessionId, params.modeId);
      },
      on_setSessionConfigOption_response: (response, params) => {
        setConfigOptions(params.sessionId as SessionId, response.configOptions);
      },
      on_prompt_response: (response, params) => {
        const sessionId = params.sessionId as SessionId;
        entry.promptingSessions.delete(sessionId);
        entry.lastSessionId = sessionId;
        endTurnTiming(sessionId, { stopReason: response.stopReason });
        const usage = sanitizeUsage(response.usage);
        if (usage) {
          addTurnUsage(sessionId, {
            timestamp: Date.now(),
            usage,
            stopReason: response.stopReason,
          });
        }
      },
      on_deleteSession_response: (_response, params) => {
        clearUsageData(params.sessionId as SessionId);
      },
      on_closeSession_response: (_response, params) => {
        clearUsageData(params.sessionId as SessionId);
      },
      on_rpc_error: (error, context) => {
        if (context.sessionId) {
          entry.promptingSessions.delete(context.sessionId);
          entry.lastSessionId = context.sessionId;
          endTurnTiming(context.sessionId, { error: error.message });
        }
        handleError(error, targetUrl);
      },
    });

    entry.agent = listeningAgent;
    connectionsRef.current.set(targetUrl, entry);
    setLiveConnectionUrls(Array.from(connectionsRef.current.keys()));

    if (targetUrl === wsUrlRef.current) {
      setAgent(listeningAgent);
      setAvailableCommands(entry.availableCommands);
      setPendingPermission(entry.pendingPermission);
    }
  });

  // Close the connection to targetUrl and reset all per-connection state
  const teardown = useEventCallback((targetUrl: ConnectionUrl) => {
    dropConnectionEntry(targetUrl, "Connection to the agent closed");

    if (multiWsManagerRef.current) {
      multiWsManagerRef.current.disconnect(targetUrl);
      // Only destroy the manager if there are no remaining connections
      if (connectionsRef.current.size === 0) {
        multiWsManagerRef.current = null;
      }
      setAgent(null);
    }

    setPendingPermission(null);
    setAvailableCommands([]);
    setIsSessionLoading(false);
  });

  const disconnect = useEventCallback((url?: ConnectionUrl) => {
    const targetUrl = url ?? wsUrlRef.current;
    dropConnectionEntry(targetUrl, "Connection to the agent closed");
    multiWsManagerRef.current?.disconnect(targetUrl);
    useAcpStore.getState().removeConnection(targetUrl);

    if (!url || url === wsUrlRef.current) {
      setActiveSessionId(null);
      setIsSessionLoading(false);
    }
    if (!keepAlive && (!url || url === wsUrlRef.current)) {
      multiWsManagerRef.current = null;
    }
  });

  const resolvePermission = useEventCallback((response: RequestPermissionResponse) => {
    const entry = connectionsRef.current.get(wsUrlRef.current);
    if (entry?.pendingPermission) {
      const permissionId = entry.pendingPermission.deferredId;
      entry.pendingPermission = null;
      setPendingPermission(null);
      syncPendingUrls();
      entry.client.resolvePermission(permissionId, response);
    }
  });

  const rejectPermissionCallback = useEventCallback((error: Error) => {
    const entry = connectionsRef.current.get(wsUrlRef.current);
    if (entry?.pendingPermission) {
      const permissionId = entry.pendingPermission.deferredId;
      entry.pendingPermission = null;
      setPendingPermission(null);
      syncPendingUrls();
      entry.client.rejectPermission(permissionId, error);
    }
  });

  // Auto-connect and URL change effect
  // biome-ignore lint/correctness/useExhaustiveDependencies: Don't include connect/disconnect to avoid re-connecting on every render
  useEffect(() => {
    if (!keepAlive) {
      setActiveSessionId(null);

      if (autoConnect) {
        void connect().catch(console.error);
      }

      const connectedUrl = wsUrl;
      return () => {
        teardown(connectedUrl);
      };
    }

    // With keepAlive:
    const prevUrl = prevWsUrlRef.current;
    if (prevUrl && prevUrl !== wsUrl) {
      const prevEntry = connectionsRef.current.get(prevUrl);
      if (prevEntry) {
        prevEntry.lastSessionId = useAcpStore.getState().activeSessionId;
      }
    }
    prevWsUrlRef.current = wsUrl;

    if (!connectionsRef.current.has(wsUrl)) {
      setActiveSessionId(null);
    }

    if (autoConnect) {
      void connect().catch(console.error);
    }

    return () => {
      const leavingEntry = connectionsRef.current.get(wsUrl);
      if (leavingEntry) {
        leavingEntry.lastSessionId = useAcpStore.getState().activeSessionId;
      }
    };
  }, [autoConnect, wsUrl, keepAlive]);

  // Unmount effect for keepAlive: close all connections when the hook unmounts
  // biome-ignore lint/correctness/useExhaustiveDependencies: Only run cleanup on unmount
  useEffect(() => {
    return () => {
      if (keepAlive) {
        for (const url of Array.from(connectionsRef.current.keys())) {
          dropConnectionEntry(url, "Connection to the agent closed");
        }
        multiWsManagerRef.current?.disconnect();
        multiWsManagerRef.current = null;
      }
    };
  }, [keepAlive]);

  return {
    connect,
    disconnect,
    connectionState: getConnection(wsUrl).state,
    liveConnectionUrls,
    pendingPermissionUrls,
    activeSessionId,
    notifications: activeSessionId ? notifications[activeSessionId] || [] : [],
    isSessionLoading,
    clearNotifications,
    clearTimeline,
    pendingPermission,
    setActiveSessionId,
    resolvePermission,
    rejectPermission: rejectPermissionCallback,
    agent,
    agentCapabilities,
    sessionMode: activeSessionId ? sessionModes[activeSessionId] : null,
    sessionConfigOptions: activeSessionId ? sessionConfigOptions[activeSessionId] : null,
    availableCommands,
    sessionUsage: activeSessionId ? (sessionUsage[activeSessionId] ?? null) : null,
    turnUsages: activeSessionId ? (turnUsages[activeSessionId] ?? []) : [],
    turnTimings: activeSessionId ? (turnTimings[activeSessionId] ?? []) : [],
  };
}
