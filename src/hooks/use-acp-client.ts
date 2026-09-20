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
  disconnect: () => void;
  connectionState: ConnectionState;

  // State management
  activeSessionId: SessionId | null;
  setActiveSessionId: (sessionId: SessionId | null) => void;
  notifications: NotificationEvent[];
  clearNotifications: (sessionId?: SessionId) => void;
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

export function useAcpClient(options: UseAcpClientOptions): UseAcpClientReturn {
  const {
    wsUrl,
    autoConnect = true,
    reconnectAttempts = 3,
    reconnectDelay = 2000,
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

  // Refs
  const multiWsManagerRef = useRef<MultiWebSocketManager | null>(null);
  const acpClientRef = useRef<AcpClient | null>(null);
  const lastProcessedSessionId = useRef<SessionId | null>(null);
  const sessionCreationInProgress = useRef<boolean>(false);

  // Handlers
  const handleConnectionStateChange = useEventCallback(
    (state: ConnectionState, url: ConnectionUrl) => {
      setConnection(url, state);
      addNotification({
        type: "connection_change",
        data: state,
      });
    },
  );

  const handleError = useEventCallback((error: Error, _url: ConnectionUrl) => {
    addNotification({
      type: "error",
      data: error,
    });
  });

  const handleSessionNotification = useEventCallback((notification: SessionNotification) => {
    addNotification({
      type: "session_notification",
      data: notification,
    });

    // Handle available commands updates
    if (notification.update.sessionUpdate === "available_commands_update") {
      setAvailableCommands(notification.update.availableCommands);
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
  });

  const handleRequestPermission = useEventCallback((params: IdentifiedPermissionRequest) => {
    setPendingPermission(params);
  });

  const connect = useEventCallback(async () => {
    if (!multiWsManagerRef.current) {
      multiWsManagerRef.current = new MultiWebSocketManager({
        onConnectionStateChange: handleConnectionStateChange,
        onError: handleError,
        reconnectAttempts: reconnectAttempts,
        reconnectDelay: reconnectDelay,
      });
    }

    const manager = multiWsManagerRef.current;
    setActiveConnection(wsUrl);
    const { readable, writable } = await manager.connect(wsUrl);
    // Torn down (e.g. wsUrl changed) while connecting: don't adopt a stale connection
    if (multiWsManagerRef.current !== manager) return;

    // Initialize the connection
    const agent = new ClientSideConnection(
      (agent) => {
        // Initialize the ACP client
        const acpClient = new AcpClient(agent, {
          ...clientOptions,
          onRequestPermission: (params) => {
            clientOptions?.onRequestPermission?.(params);
            handleRequestPermission(params);
          },
          onSessionNotification: (params) => {
            clientOptions?.onSessionNotification?.(params);
            handleSessionNotification(params);
          },
          onRpcError: (error) => {
            clientOptions?.onRpcError?.(error);
            handleError(error, wsUrl);
          },
        });
        acpClientRef.current = acpClient;
        return acpClient;
      },
      ndJsonStream(writable, readable as ReadableStream<Uint8Array>),
    );

    const listeningAgent: Agent = new ListeningAgent(agent, {
      on_initialize_response: (response) => {
        const capabilities = response.agentCapabilities;
        console.log("[acp] Agent capabilities", capabilities);
        const connectionState = getConnection(wsUrl);
        setConnection(wsUrl, connectionState.state, capabilities);
      },
      on_newSession_response: (response) => {
        console.log("[acp] New session created", response);
        const sessionId = response.sessionId as SessionId;
        setActiveSessionId(sessionId);
        setModeState(sessionId, response.modes);
        setConfigOptions(sessionId, response.configOptions);
      },
      on_loadSession_response: (response, params) => {
        console.log("[acp] Session resumed", params);
        const sessionId = params.sessionId as SessionId;
        setActiveSessionId(sessionId);
        setModeState(sessionId, response?.modes);
        setConfigOptions(sessionId, response?.configOptions);
      },
      on_prompt_start: (params) => {
        startTurnTiming(params.sessionId as SessionId);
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
        endTurnTiming(params.sessionId as SessionId, { stopReason: response.stopReason });
        // Nothing validates a prompt response on the client path, and `usage` is an
        // experimental field, so it is checked here rather than trusted from its type.
        const usage = sanitizeUsage(response.usage);
        if (usage) {
          addTurnUsage(params.sessionId as SessionId, {
            timestamp: Date.now(),
            usage,
            stopReason: response.stopReason,
          });
        }
      },
      // A session that is gone keeps no telemetry: without this its tokens and cost stayed
      // in the store for the life of the page, counted into every total.
      on_deleteSession_response: (_response, params) => {
        clearUsageData(params.sessionId as SessionId);
      },
      on_closeSession_response: (_response, params) => {
        clearUsageData(params.sessionId as SessionId);
      },
      on_rpc_error: (error) => {
        // A failed prompt rejects rather than returning, so on_prompt_response never fires
        // and the turn would stay open forever. The error carries no session, so it is
        // attributed to the active one — which is the session a prompt was issued on. If no
        // turn is open there, endTurnTiming is a no-op and nothing is invented.
        if (activeSessionId) {
          endTurnTiming(activeSessionId, { error: error.message });
        }
        handleError(error, wsUrl);
      },
    });

    setAgent(listeningAgent);
  });

  // Close the connection to targetUrl and reset all per-connection state
  const teardown = useEventCallback((targetUrl: ConnectionUrl) => {
    if (multiWsManagerRef.current) {
      multiWsManagerRef.current.disconnect(targetUrl);
      multiWsManagerRef.current = null;
      acpClientRef.current = null;
      setAgent(null);
    }

    setPendingPermission(null);
    setAvailableCommands([]);
    // Reset session creation safeguards on full disconnect
    sessionCreationInProgress.current = false;
    lastProcessedSessionId.current = null;
    setIsSessionLoading(false);
  });

  const disconnect = useEventCallback((url?: ConnectionUrl) => {
    if (url) {
      multiWsManagerRef.current?.disconnect(url);
      return;
    }
    teardown(wsUrl);
  });

  const resolvePermission = useEventCallback((response: RequestPermissionResponse) => {
    if (pendingPermission && acpClientRef.current) {
      const permissionId = pendingPermission.deferredId;
      if (permissionId) {
        acpClientRef.current.resolvePermission(permissionId, response);
      }
    }
    setPendingPermission(null);
  });

  const rejectPermissionCallback = useEventCallback((error: Error) => {
    if (pendingPermission && acpClientRef.current) {
      const permissionId = pendingPermission.deferredId;
      if (permissionId) {
        acpClientRef.current.rejectPermission(permissionId, error);
      }
    }
    setPendingPermission(null);
  });

  // Auto-connect on mount if specified
  // biome-ignore lint/correctness/useExhaustiveDependencies: Don't include connect/disconnect to avoid re-connecting on every render
  useEffect(() => {
    // Reset the active session id as the connection is being established
    setActiveSessionId(null);

    if (autoConnect) {
      void connect().catch(console.error);
    }

    // Tear down the URL this effect connected to. Calling disconnect() here would
    // read the latest wsUrl, which is already the next one when wsUrl changes,
    // and leave the previous WebSocket (and the agent behind it) open.
    const connectedUrl = wsUrl;
    return () => {
      teardown(connectedUrl);
    };
  }, [autoConnect, wsUrl]);

  return {
    connect,
    disconnect,
    connectionState: getConnection(wsUrl).state,
    activeSessionId,
    notifications: activeSessionId ? notifications[activeSessionId] || [] : [],
    isSessionLoading,
    clearNotifications,
    pendingPermission,
    setActiveSessionId,
    resolvePermission,
    rejectPermission: rejectPermissionCallback,
    agent: agent,
    agentCapabilities,
    sessionMode: activeSessionId ? sessionModes[activeSessionId] : null,
    sessionConfigOptions: activeSessionId ? sessionConfigOptions[activeSessionId] : null,
    availableCommands,
    sessionUsage: activeSessionId ? (sessionUsage[activeSessionId] ?? null) : null,
    turnUsages: activeSessionId ? (turnUsages[activeSessionId] ?? []) : [],
    turnTimings: activeSessionId ? (turnTimings[activeSessionId] ?? []) : [],
  };
}
