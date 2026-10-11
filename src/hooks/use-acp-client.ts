import {
  type Agent,
  type AgentCapabilities,
  type AvailableCommand,
  ClientSideConnection,
  type Implementation,
  type McpServer,
  ndJsonStream,
  type PromptRequest,
  type PromptResponse,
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
import { describeTurnError, HUB_AWAIT_TURN_METHOD, hubTurn } from "../client/hub.js";
import { MultiWebSocketManager } from "../connection/websocket-manager.js";
import {
  contextKey,
  currentEffort,
  currentModel,
  type ObservabilityRecord,
} from "../observability.js";
import { useAcpStore } from "../state/atoms.js";
import { openTurnIndex, type TurnOutcome } from "../state/timing.js";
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
  /**
   * Names this page to a bridge that keeps agents across reloads (the demo's `demo/hub`), so that
   * reloading the page re-attaches to the same agent process instead of ending it. Sent as the
   * `acp.client.<id>` WebSocket subprotocol. Keep the id stable for as long as the agent should
   * live, e.g. in `sessionStorage`. Bridges that do not know about it ignore it. Read when the first
   * connection is made; later changes are not applied.
   */
  clientId?: string;

  // Client options
  clientOptions?: Partial<AcpClientOptions>;

  /**
   * Called with one record per finished prompt turn, and one whenever a session's context window
   * or cost changes. The library keeps nothing itself: send these wherever they should live.
   * A throw here is logged and swallowed, so it can never break a turn.
   */
  onObservabilityRecord?: (record: ObservabilityRecord) => void;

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

  /**
   * Sends a prompt as an aside: the exchange stays out of the notifications, the turn timings
   * and usages, and the observability records, and the agent's reply comes back as text. For
   * asking an agent about itself (a local slash command such as Claude Code's `/context`), not
   * for conversation. Rejects when the selected agent is not connected, or the session already
   * has a prompt running.
   */
  ask: (params: PromptRequest) => Promise<{ response: PromptResponse; text: string }>;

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
  connection: Agent; // the same agent without the callbacks, for an aside
  client: AcpClient;
  pendingPermission: IdentifiedPermissionRequest | null;
  availableCommands: AvailableCommand[];
  lastSessionId: SessionId | null; // restored when the user switches back
  promptingSessions: Set<SessionId>; // turns in flight on this connection
  agentInfo: Implementation | null; // from `initialize`
  turnModels: Map<SessionId, string | null>; // the model each open turn started on
  turnEfforts: Map<SessionId, string | null>; // and the thought level
  contextKeys: Map<SessionId, string>; // last usage_update recorded, to skip repeats
  asides: Map<SessionId, string[]>; // the reply so far of each aside in flight
}

type TurnRecordUsage = Extract<ObservabilityRecord, { kind: "turn" }>["usage"];

/** The updates that are an exchange's own words, which an aside keeps to itself */
const MESSAGE_CHUNKS = new Set([
  "user_message_chunk",
  "agent_message_chunk",
  "agent_thought_chunk",
]);

export function useAcpClient(options: UseAcpClientOptions): UseAcpClientReturn {
  const {
    wsUrl,
    autoConnect = true,
    reconnectAttempts = 3,
    reconnectDelay = 2000,
    keepAlive = false,
    clientId,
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

  const emitRecord = useEventCallback((record: ObservabilityRecord) => {
    try {
      options.onObservabilityRecord?.(record);
    } catch (error) {
      console.error("[acp] onObservabilityRecord threw", error);
    }
  });

  // Emit the finished turn `turnId`, if the store still holds it
  const emitTurnRecord = useEventCallback(
    (
      entry: LiveConnection,
      url: ConnectionUrl,
      sessionId: SessionId,
      turnId: string,
      usage: TurnRecordUsage,
      meta: PromptResponse["_meta"],
    ) => {
      const timing = useAcpStore.getState().turnTimings[sessionId]?.find((t) => t.id === turnId);
      if (!timing) return;
      emitRecord({
        kind: "turn",
        id: timing.id,
        sessionId,
        connectionUrl: url,
        occurredAt: timing.endedAt ?? timing.startedAt,
        model: entry.turnModels.get(sessionId) ?? null,
        effort: entry.turnEfforts.get(sessionId) ?? null,
        agentInfo: entry.agentInfo,
        timing,
        usage,
        meta: meta ?? null,
      });
    },
  );

  /**
   * A bridge that keeps agents across reloads (demo/hub) answers `session/load` for a session that
   * was mid-turn when this page started, and says so in `_meta`. The turn belongs to the page that
   * is gone; this one picks it up: it opens the turn at the time it really began, asks the bridge
   * to say when it ends, and finishes it exactly as a prompt response would (timing, usage, the
   * observability record), so the composer, the timeline and the dashboards behave as if the page
   * had never reloaded.
   */
  const adoptTurn = useEventCallback(
    async (entry: LiveConnection, url: ConnectionUrl, sessionId: SessionId, startedAt: number) => {
      entry.promptingSessions.add(sessionId);
      startTurnTiming(sessionId, startedAt);
      const configOptions = useAcpStore.getState().sessionConfigOptions[sessionId];
      entry.turnModels.set(sessionId, currentModel(configOptions));
      entry.turnEfforts.set(sessionId, currentEffort(configOptions));
      try {
        const result = await entry.agent.extMethod(HUB_AWAIT_TURN_METHOD, { sessionId });
        if (result.turn !== true) {
          // The bridge has no turn to report after all: close the one just opened
          finishTurn(entry, url, sessionId, {});
        } else if (result.error !== undefined) {
          finishTurn(entry, url, sessionId, { error: describeTurnError(result.error) });
        } else {
          const response = {
            stopReason: result.stopReason,
            usage: result.usage,
            _meta: result._meta,
          } as PromptResponse;
          finishTurn(entry, url, sessionId, { stopReason: response.stopReason }, response);
        }
      } catch (error) {
        finishTurn(entry, url, sessionId, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // End the open turn on `sessionId`, keep its usage under the same id, and record it
  const finishTurn = useEventCallback(
    (
      entry: LiveConnection,
      url: ConnectionUrl,
      sessionId: SessionId,
      outcome: TurnOutcome,
      response?: PromptResponse,
    ) => {
      const timings = useAcpStore.getState().turnTimings[sessionId] ?? [];
      const open = openTurnIndex(timings);
      const turnId = open === -1 ? undefined : timings[open]?.id;

      entry.promptingSessions.delete(sessionId);
      endTurnTiming(sessionId, outcome);
      // Nothing validates a prompt response on the client path, and `usage` is an
      // experimental field, so it is checked here rather than trusted from its type.
      const usage = sanitizeUsage(response?.usage);
      if (usage) {
        addTurnUsage(sessionId, {
          id: turnId,
          timestamp: Date.now(),
          usage,
          stopReason: response?.stopReason,
        });
      }
      if (turnId) emitTurnRecord(entry, url, sessionId, turnId, usage, response?._meta);
      entry.turnModels.delete(sessionId);
      entry.turnEfforts.delete(sessionId);
    },
  );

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

    for (const sessionId of Array.from(entry.promptingSessions)) {
      finishTurn(entry, targetUrl, sessionId, {
        error: reason ?? "Connection to the agent closed",
      });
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
      const entry = connectionsRef.current.get(targetUrl);

      // An aside's exchange is its caller's alone: its messages are kept for the caller and go
      // no further. Anything else the agent says meanwhile (a usage update, say) is real.
      const aside = entry?.asides.get(notification.sessionId as SessionId);
      if (aside && MESSAGE_CHUNKS.has(notification.update.sessionUpdate)) {
        const update = notification.update;
        if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
          aside.push(update.content.text);
        }
        return;
      }

      addNotification({
        type: "session_notification",
        data: notification,
      });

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
        const sessionId = notification.sessionId as SessionId;
        setSessionUsage(sessionId, notification.update);

        // Record what the store now holds (cost is carried forward through updates that omit
        // it), and only when it differs from the last one recorded for this session
        const merged = useAcpStore.getState().sessionUsage[sessionId];
        if (entry && merged && entry.contextKeys.get(sessionId) !== contextKey(merged)) {
          entry.contextKeys.set(sessionId, contextKey(merged));
          const state = useAcpStore.getState();
          const timings = state.turnTimings[sessionId] ?? [];
          const open = openTurnIndex(timings);
          const turn = open === -1 ? timings[timings.length - 1] : timings[open];
          emitRecord({
            kind: "context",
            id: crypto.randomUUID(),
            sessionId,
            connectionUrl: targetUrl,
            occurredAt: Date.now(),
            model: currentModel(state.sessionConfigOptions[sessionId]),
            effort: currentEffort(state.sessionConfigOptions[sessionId]),
            agentInfo: entry.agentInfo,
            usage: merged,
            turnId: turn?.id ?? null,
          });
        }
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

  const ask = useEventCallback(async (params: PromptRequest) => {
    const entry = connectionsRef.current.get(wsUrlRef.current);
    if (!entry) throw new Error("Not connected to the agent");
    const sessionId = params.sessionId as SessionId;
    if (entry.promptingSessions.has(sessionId) || entry.asides.has(sessionId)) {
      throw new Error("A prompt is already running on this session");
    }
    const reply: string[] = [];
    entry.asides.set(sessionId, reply);
    try {
      // Past the listening agent, so no turn is opened, timed or recorded for it
      const response = await entry.connection.prompt(params);
      return { response, text: reply.join("") };
    } finally {
      entry.asides.delete(sessionId);
    }
  });

  // Connects `targetUrl`: the selected agent, or one whose retry just got through. Only the
  // selected one becomes the active connection; another is wired up in the background.
  const connectTo = useEventCallback(async (targetUrl: ConnectionUrl) => {
    const selected = targetUrl === wsUrlRef.current;

    // If targetUrl already has a live entry, restore state and return
    const existing = connectionsRef.current.get(targetUrl);
    if (existing) {
      if (!selected) return;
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
        protocols: clientId ? [`acp.client.${clientId}`] : undefined,
        onConnectionStateChange: handleConnectionStateChange,
        onError: handleError,
        // The connect() that failed has rejected; a retry that opens the socket needs the
        // agent client built on it, or the connection says "connected" and never speaks
        onReconnect: (url) => {
          void connectTo(url).catch(console.error);
        },
        reconnectAttempts: reconnectAttempts,
        reconnectDelay: reconnectDelay,
      });
    }

    const manager = multiWsManagerRef.current;
    if (selected) setActiveConnection(targetUrl);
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
      connection: null as unknown as Agent,
      client: null as unknown as AcpClient,
      pendingPermission: null,
      availableCommands: [],
      lastSessionId: null,
      promptingSessions: new Set<SessionId>(),
      agentInfo: null,
      turnModels: new Map<SessionId, string | null>(),
      turnEfforts: new Map<SessionId, string | null>(),
      contextKeys: new Map<SessionId, string>(),
      asides: new Map<SessionId, string[]>(),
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
        entry.agentInfo = response.agentInfo ?? null;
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
        const resumed = hubTurn(response);
        if (resumed) void adoptTurn(entry, targetUrl, sessionId, resumed.startedAt);
      },
      on_prompt_start: (params) => {
        const sessionId = params.sessionId as SessionId;
        entry.lastSessionId = sessionId;

        // A turn that never returned is closed as interrupted by startTurnTiming. Take its id
        // first, so it is recorded too, and under the model it actually ran on.
        const timings = useAcpStore.getState().turnTimings[sessionId] ?? [];
        const interruptedIndex = openTurnIndex(timings);
        const interruptedId = interruptedIndex === -1 ? undefined : timings[interruptedIndex]?.id;

        entry.promptingSessions.add(sessionId);
        startTurnTiming(sessionId);
        if (interruptedId) emitTurnRecord(entry, targetUrl, sessionId, interruptedId, null, null);

        // Read now, so switching model mid-turn does not relabel the turn
        const configOptions = useAcpStore.getState().sessionConfigOptions[sessionId];
        entry.turnModels.set(sessionId, currentModel(configOptions));
        entry.turnEfforts.set(sessionId, currentEffort(configOptions));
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
        entry.lastSessionId = sessionId;
        finishTurn(entry, targetUrl, sessionId, { stopReason: response.stopReason }, response);
      },
      on_deleteSession_response: (_response, params) => {
        clearUsageData(params.sessionId as SessionId);
      },
      on_closeSession_response: (_response, params) => {
        clearUsageData(params.sessionId as SessionId);
      },
      on_rpc_error: (error, context) => {
        if (context.sessionId) {
          entry.lastSessionId = context.sessionId;
          // Only a failed prompt ends the turn: a failed setSessionMode, say, leaves it running
          if (context.method === "prompt") {
            finishTurn(entry, targetUrl, context.sessionId, { error: error.message });
          }
        }
        handleError(error, targetUrl);
      },
    });

    entry.agent = listeningAgent;
    entry.connection = agent;
    connectionsRef.current.set(targetUrl, entry);
    setLiveConnectionUrls(Array.from(connectionsRef.current.keys()));

    if (targetUrl === wsUrlRef.current) {
      setAgent(listeningAgent);
      setAvailableCommands(entry.availableCommands);
      setPendingPermission(entry.pendingPermission);
    }
  });

  const connect = useEventCallback(() => connectTo(wsUrlRef.current));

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
    ask,
    sessionMode: activeSessionId ? sessionModes[activeSessionId] : null,
    sessionConfigOptions: activeSessionId ? sessionConfigOptions[activeSessionId] : null,
    availableCommands,
    sessionUsage: activeSessionId ? (sessionUsage[activeSessionId] ?? null) : null,
    turnUsages: activeSessionId ? (turnUsages[activeSessionId] ?? []) : [],
    turnTimings: activeSessionId ? (turnTimings[activeSessionId] ?? []) : [],
  };
}
