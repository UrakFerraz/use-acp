import {
  type AgentCapabilities,
  type AuthMethod,
  PROTOCOL_VERSION,
  type SessionInfo,
} from "@agentclientprotocol/sdk";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import type { AgentModelConfig } from "@/components/agent-config-dialog";
import { AppSidebar } from "@/components/app-sidebar";
import { AuthDialog } from "@/components/auth-dialog";
import { ChatComposer } from "@/components/chat-composer";
import { ChatHeader } from "@/components/chat-header";
import { GuardianView } from "@/components/guardian/guardian-view";
import { KanbanView } from "@/components/kanban/kanban-view";
import { NewioView } from "@/components/newio/newio-view";
import { ObservabilityPage } from "@/components/observability/observability-page";
import { PermissionRequest } from "@/components/permission-request";
import { SoftwareFactoryView } from "@/components/software-factory-view";
import { TeammatesPanel } from "@/components/teammates-panel";
import { ThemeProvider } from "@/components/theme-provider";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import {
  configChangesToApply,
  readSavedConfigs,
  readSeenOptions,
  storeSavedConfigs,
  storeSeenOptions,
  withSavedValues,
} from "@/lib/agent-config";
import { droppedAgentIds } from "@/lib/agent-liveness";
import { AGENT_CONFIGS, type Session } from "@/lib/agents";
import { parseContextReport } from "@/lib/claude-context";
import { getClientId } from "@/lib/client-id";
import { DEPLOYMENT } from "@/lib/deployment";
import { adwToApply, configToApply, FACTORY_AGENT_ID } from "@/lib/factory-selection";
import { disallowedCurrentModel, restrictModelOptions } from "@/lib/model-allowlist";
import { resolveModelEffortChange, splitModelEffort } from "@/lib/model-effort";
import { getObservabilityReporter } from "@/lib/observability-api";
import { agentForUrl, contextReportRow, toObservabilityEvents } from "@/lib/observability-events";
import { mergeSessionView } from "@/lib/observability-merge";
import {
  acceptImageFiles,
  type PromptImage,
  promptBlocks,
  readPromptImage,
} from "@/lib/prompt-images";
import { modeFromConfigOptions } from "@/lib/session-mode";
import { TEAM_AGENT_ID, teamToApply } from "@/lib/team-selection";
import { teammateStates } from "@/lib/teammates";
import { forgetLastSession, readUiState, writeUiState } from "@/lib/ui-state";
import type { DemoView } from "@/lib/views";
import {
  folderFor,
  readStoredFolder,
  readStoredFolders,
  resumeFolder,
  sameFolder,
  storeFolders,
} from "@/lib/workspace-folder";
import { useAcpClient } from "../src/hooks/use-acp-client.js";
import { currentEffort, currentModel } from "../src/observability.js";
import { useAcpStore } from "../src/state/atoms.js";
import { openTurnIndex } from "../src/state/timing.js";
import type { SessionId } from "../src/state/types.js";
import { JsonRpcError } from "../src/utils/jsonrpc-error.js";
import { NotificationTimeline } from "./components/timeline-components.js";
import { useFactoryRoute } from "./hooks/use-factory-route.js";
import { useGuardian } from "./hooks/use-guardian.js";
import { useKanbanRoute } from "./hooks/use-kanban-route.js";
import { useNewioRoute } from "./hooks/use-newio-route.js";
import { useSessionHistory } from "./hooks/use-session-history.js";
import {
  ADW_CONFIG_ID,
  ADWS,
  CONFIG_CONFIG_ID,
  CONFIG_PRESETS,
  DEFAULT_CONFIG_ID,
} from "./software-factory-acp/adw-catalog.ts";
import { TEAM_CONFIG_ID, TEAMS } from "./teams-acp/teams.ts";

// The ADW and config pickers show a fixed catalog, read off adw-catalog.ts's own exports so the
// sidebar never needs a live session to know what is offered (mirrors TEAMS below).
const FACTORY_ADWS = ADWS.map((adw) => ({
  id: adw.id,
  name: adw.name,
  description: adw.description,
}));
const FACTORY_CONFIGS = CONFIG_PRESETS.map((preset) => ({ ...preset }));

// ACP's auth_required error code
const AUTH_REQUIRED_CODE = -32000;

// Agents without session/delete keep listing sessions the user deleted; remember them across reloads
const DISMISSED_SESSIONS_KEY = "acp-demo:dismissed-sessions";

function loadDismissedSessionIds(): Set<string> {
  try {
    const stored = JSON.parse(localStorage.getItem(DISMISSED_SESSIONS_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored : []);
  } catch {
    return new Set();
  }
}

const dismissedSessionIds = loadDismissedSessionIds();

function dismissSessionId(sessionId: string) {
  dismissedSessionIds.add(sessionId);
  try {
    localStorage.setItem(DISMISSED_SESSIONS_KEY, JSON.stringify([...dismissedSessionIds]));
  } catch {
    // Storage unavailable: the id is still filtered until the page reloads
  }
}

function useAsync<T extends unknown[], R>(
  asyncFn: (...args: T) => Promise<R>,
): [(...args: T) => Promise<R | undefined>, boolean, Error | null] {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const execute = useCallback(
    async (...args: T): Promise<R | undefined> => {
      setLoading(true);
      setError(null);
      try {
        const result = await asyncFn(...args);
        return result;
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        setError(error);
        console.error("Async operation failed:", error);
        return undefined;
      } finally {
        setLoading(false);
      }
    },
    [asyncFn],
  );

  return [execute, loading, error];
}

const EMPTY_SESSION_SET = new Set<string>();

function AcpDemo() {
  // What was on screen before a reload (or a hot reload): the picks, the view and the session each
  // agent was last on. Read once; the effects below keep it current.
  const [remembered] = useState(() =>
    readUiState({
      agents: AGENT_CONFIGS.map((a) => a.id),
      teams: TEAMS.map((t) => t.id),
      adws: ADWS.map((a) => a.id),
      configs: FACTORY_CONFIGS.map((c) => c.id),
    }),
  );
  // Names this tab to the hub, so a reload finds its agents (and their running turns) where it left them
  const [clientId] = useState(getClientId);

  // Multi-agent state
  const [selectedAgentId, setSelectedAgentId] = useState<string>(
    remembered.agentId ?? AGENT_CONFIGS[0].id,
  );
  // The Agents Teams picker is separate from the agent picker; it owns which team runs
  const [selectedTeamId, setSelectedTeamId] = useState<string>(remembered.teamId ?? TEAMS[0].id);
  // The Software Factory pickers are separate from the agent picker too, and from each other:
  // which ADW to run and which config staffs its agents are independent session config options
  const [selectedAdwId, setSelectedAdwId] = useState<string>(remembered.adwId ?? ADWS[0].id);
  const [selectedConfigId, setSelectedConfigId] = useState<string>(
    remembered.configId ?? DEFAULT_CONFIG_ID,
  );
  const [customWsUrl, setCustomWsUrl] = useState("ws://localhost:8000/message");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [promptText, setPromptText] = useState("");
  const [promptImages, setPromptImages] = useState<PromptImage[]>([]);
  // The factory's pages live in the URL hash (#/factory/...), so a run is a link and back works;
  // the hash decides whether the factory view is showing.
  const {
    route: factoryRoute,
    navigate: navigateFactory,
    clear: clearFactoryRoute,
  } = useFactoryRoute();
  // Newio (the agent-native messaging port, demo/NEWIO-PLAN.md) routes by hash too (#/newio/...)
  const {
    route: newioHashRoute,
    navigate: navigateNewio,
    clear: clearNewioRoute,
  } = useNewioRoute();
  // A build without Newio (VITE_NEWIO=off) never opens it, whatever the hash says
  const newioRoute = DEPLOYMENT.newio ? newioHashRoute : null;
  // The kanban (demo/KANBAN-PLAN.md) as well (#/kanban/...), so an open card is a link
  const {
    route: kanbanRoute,
    navigate: navigateKanban,
    clear: clearKanbanRoute,
  } = useKanbanRoute();
  const [otherView, setOtherView] = useState<
    Exclude<DemoView, "software-factory" | "kanban" | "newio">
  >(remembered.view ?? "chat");
  const activeView: DemoView = factoryRoute
    ? "software-factory"
    : kanbanRoute
      ? "kanban"
      : newioRoute
        ? "newio"
        : otherView;
  const setActiveView = useCallback(
    (view: DemoView) => {
      if (view === "software-factory") {
        clearNewioRoute();
        clearKanbanRoute();
        if (!factoryRoute) navigateFactory({ page: "runs" });
        return;
      }
      if (view === "kanban") {
        clearFactoryRoute();
        clearNewioRoute();
        if (!kanbanRoute) navigateKanban({ page: "board", cardId: null });
        return;
      }
      if (view === "newio") {
        clearFactoryRoute();
        clearKanbanRoute();
        if (!newioRoute) navigateNewio({ page: "conversations", conversationId: null });
        return;
      }
      clearFactoryRoute();
      clearKanbanRoute();
      clearNewioRoute();
      setOtherView(view);
    },
    [
      factoryRoute,
      navigateFactory,
      clearFactoryRoute,
      kanbanRoute,
      navigateKanban,
      clearKanbanRoute,
      newioRoute,
      navigateNewio,
      clearNewioRoute,
    ],
  );
  // Polled on every screen: the sidebar shows what the Process Guardian flagged, and a toast
  // announces a newly flagged process wherever the user is
  const openGuardian = useCallback(() => setActiveView("guardian"), [setActiveView]);
  const guardian = useGuardian({ onOpen: openGuardian });
  // Sessions only live inside the agent process behind the current connection
  // (a bridge without a client id, such as stdio-to-ws, spawns a fresh process per WebSocket), so track which ones each knows.
  const [liveSessionIdsByAgent, setLiveSessionIdsByAgent] = useState<Record<string, Set<string>>>(
    {},
  );
  const [liveCapabilitiesByAgent, setLiveCapabilitiesByAgent] = useState<
    Record<string, AgentCapabilities | null>
  >({});
  const [liveAuthMethodsByAgent, setLiveAuthMethodsByAgent] = useState<
    Record<string, AuthMethod[]>
  >({});
  // Shown when the agent answers session/new with auth_required
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authPendingMethodId, setAuthPendingMethodId] = useState<string | null>(null);

  // Where each agent works, by agent id. Only ever set to a folder the picker has checked, and only
  // by an explicit pick in that agent's field: switching, reconnecting and resuming just read it.
  const [cwdByAgent, setCwdByAgent] = useState(() => readStoredFolders());
  // What an agent with no folder of its own uses: the single folder saved before there was one each
  const [legacyFolder] = useState(() => readStoredFolder());
  const setCwdFor = useCallback((agentId: string, path: string) => {
    setCwdByAgent((prev) => ({ ...prev, [agentId]: path }));
  }, []);
  const cwdByAgentRef = useRef(cwdByAgent);
  // A typed folder is verified before it applies; a session started meanwhile would use the old one
  const [folderChecking, setFolderChecking] = useState(false);
  // What each agent last offered for model and effort, and what the user picked for it. Both are
  // per agent: the options only exist inside a session, so the picks are applied to its next one.
  const [seenOptions, setSeenOptions] = useState(() => readSeenOptions());
  const [savedConfigs, setSavedConfigs] = useState(() => readSavedConfigs());
  useEffect(() => storeSeenOptions(seenOptions), [seenOptions]);
  useEffect(() => storeSavedConfigs(savedConfigs), [savedConfigs]);
  const setSavedConfigFor = useCallback(
    (agentId: string, configId: string, value: string | boolean) => {
      setSavedConfigs((prev) => ({ ...prev, [agentId]: { ...prev[agentId], [configId]: value } }));
    },
    [],
  );
  // Sessions this page created, which get the agent's saved choices; resumed ones keep their own
  const createdSessionsRef = useRef(new Set<string>());
  const appliedSavedRef = useRef(new Set<string>());

  // Every agent's folder, for its card
  const folderByAgent = useMemo(
    () =>
      Object.fromEntries(
        AGENT_CONFIGS.map((a) => [a.id, folderFor(cwdByAgent, a.id, legacyFolder)]),
      ),
    [cwdByAgent, legacyFolder],
  );

  // Get current agent config
  const selectedAgent = AGENT_CONFIGS.find((a) => a.id === selectedAgentId) || AGENT_CONFIGS[0];
  const cwd = folderFor(cwdByAgent, selectedAgentId, legacyFolder);
  const cwdRef = useRef(cwd);
  useEffect(() => {
    cwdRef.current = cwd;
    cwdByAgentRef.current = cwdByAgent;
    storeFolders(cwdByAgent);
  }, [cwd, cwdByAgent]);
  const wsUrl = selectedAgent?.id === "custom" ? customWsUrl : selectedAgent?.wsUrl;

  const liveSessionIds = liveSessionIdsByAgent[selectedAgentId] ?? EMPTY_SESSION_SET;
  const liveCapabilities = liveCapabilitiesByAgent[selectedAgentId] ?? null;
  const liveAuthMethods = liveAuthMethodsByAgent[selectedAgentId] ?? [];

  const {
    connect,
    disconnect,
    connectionState,
    notifications,
    clearNotifications,
    clearTimeline,
    pendingPermissionUrls,
    pendingPermission,
    resolvePermission,
    agent: acp,
    ask,
    availableCommands,
    sessionMode,
    sessionConfigOptions,
    activeSessionId,
    setActiveSessionId,
    sessionUsage,
    turnUsages,
    turnTimings,
  } = useAcpClient({
    wsUrl,
    keepAlive: true,
    clientId,
    reconnectAttempts: 3,
    reconnectDelay: 2000,
    // Every finished turn and context change goes to the observability database, in the
    // background: the reporter queues and retries, so a backend that is down costs nothing here
    onObservabilityRecord: (record) => {
      getObservabilityReporter().push(
        toObservabilityEvents(record, agentForUrl(record.connectionUrl, customWsUrl)),
      );
    },
  });

  useEffect(() => {
    if (notifications.length > 0) {
      console.log("Notifications:", notifications);
    }
  }, [notifications]);

  const agentName = selectedAgent?.name || "";
  // Read inside the connection effect, which must only re-run when the connection changes
  const selectedAgentRef = useRef({ id: selectedAgentId, name: agentName });
  selectedAgentRef.current = { id: selectedAgentId, name: agentName };
  // Session that was open when the user switched away from each agent, reopened on return
  const lastSessionByAgentRef = useRef<Record<string, string>>({
    ...remembered.lastSessionByAgent,
  });
  const pendingRestoreRef = useRef<string | null>(null);
  const seenAgentsRef = useRef(new WeakSet<object>());
  const acpOwnerRef = useRef(new WeakMap<object, { id: string; name: string }>());
  // Read by callbacks that must see the sessions as they are now, not as they were when made
  const sessionsRef = useRef<Session[]>([]);
  sessionsRef.current = sessions;

  // Every new connection is a new agent process: ask the agent what it supports
  // (loadSession decides whether resume can work) and, when it can list sessions,
  // pull its stored ones so they survive a page reload. Only run once per agent instance.
  useEffect(() => {
    if (!acp) {
      setIsAuthOpen(false);
      return;
    }
    if (seenAgentsRef.current.has(acp)) return;
    seenAgentsRef.current.add(acp);

    let cancelled = false;
    const { id: agentId, name } = selectedAgentRef.current;
    // Read later by the session-list effect, which must not guess the agent from what is selected
    acpOwnerRef.current.set(acp, { id: agentId, name });
    pendingRestoreRef.current = lastSessionByAgentRef.current[agentId] ?? null;

    const syncConnection = async () => {
      const { agentCapabilities, authMethods } = await acp.initialize({
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          // Lets agents offer on/off settings such as fast mode
          session: { configOptions: { boolean: {} } },
        },
      });
      if (cancelled) return;
      setLiveCapabilitiesByAgent((prev) => ({
        ...prev,
        [agentId]: agentCapabilities ?? null,
      }));
      setLiveAuthMethodsByAgent((prev) => ({
        ...prev,
        [agentId]: authMethods ?? [],
      }));
    };

    syncConnection().catch((error) => console.error("Syncing agent sessions failed:", error));
    return () => {
      cancelled = true;
    };
  }, [acp]);

  // What each agent has stored for the selected folder. It runs again when the folder changes, so
  // every folder shows its own sessions; the sessions of other folders stay in the list, hidden.
  useEffect(() => {
    if (!acp?.listSessions) return;
    const owner = acpOwnerRef.current.get(acp);
    if (!owner || !liveCapabilitiesByAgent[owner.id]?.sessionCapabilities?.list) return;

    let cancelled = false;
    // The folder of the agent this connection belongs to, which lags the selected agent in a switch
    const folder = folderFor(cwdByAgent, owner.id, legacyFolder);
    const sync = async () => {
      const stored: SessionInfo[] = [];
      let cursor: string | null | undefined;
      do {
        const page = await acp.listSessions?.({ cwd: folder, cursor });
        if (!page) return;
        stored.push(...page.sessions);
        cursor = page.nextCursor;
      } while (cursor && !cancelled);
      if (cancelled) return;

      setSessions((prev) => {
        const known = new Set(prev.map((s) => s.id));
        const restored = stored
          .filter((s) => !known.has(s.sessionId) && !dismissedSessionIds.has(s.sessionId))
          .map((s): Session => {
            const updatedAt = s.updatedAt ? new Date(s.updatedAt) : new Date();
            return {
              id: s.sessionId,
              agentId: owner.id,
              agentName: owner.name,
              // What the agent says it is. Its own folder, not necessarily the one asked for.
              cwd: s.cwd || folder,
              title: s.title ?? undefined,
              createdAt: updatedAt,
              lastActiveAt: updatedAt,
            };
          });
        return restored.length > 0 ? [...prev, ...restored] : prev;
      });
    };
    sync().catch((error) => console.error("Listing agent sessions failed:", error));
    return () => {
      cancelled = true;
    };
  }, [acp, cwdByAgent, legacyFolder, liveCapabilitiesByAgent]);

  const markSessionLive = useCallback((agentId: string, sessionId: string) => {
    setLiveSessionIdsByAgent((prev) => {
      const current = prev[agentId] ?? new Set<string>();
      const next = new Set(current);
      next.add(sessionId);
      return { ...prev, [agentId]: next };
    });
  }, []);

  // Make sure the current agent process knows this session, reloading it if needed.
  const ensureSessionLive = useCallback(
    async (sessionId: string) => {
      if (!acp) throw new Error("ACP not connected");
      if (liveSessionIds.has(sessionId)) return;
      // Until initialize answers, "can't reload" and "don't know yet" look the same
      if (!liveCapabilities) {
        throw new Error("Still connecting to the agent. Try again in a moment.");
      }
      if (!liveCapabilities.loadSession || !acp.loadSession) {
        throw new Error(
          "This session ended when the connection to the agent closed, and the agent cannot reload sessions. Start a new session.",
        );
      }
      // The agent replays the whole conversation while loading, so drop the stale copy first (timeline only)
      clearTimeline(sessionId as SessionId);
      // The folder the session was created in, not the one selected now. Reads only.
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      const folder = session
        ? resumeFolder(session, cwdByAgentRef.current, legacyFolder)
        : folderFor(cwdByAgentRef.current, selectedAgentId, legacyFolder);
      await acp.loadSession({ sessionId, cwd: folder, mcpServers: [] });
      markSessionLive(selectedAgentId, sessionId);
    },
    [
      acp,
      liveSessionIds,
      liveCapabilities,
      clearTimeline,
      markSessionLive,
      selectedAgentId,
      legacyFolder,
    ],
  );

  const [executeNewSession, isCreatingSession, newSessionError] = useAsync(
    useCallback(async () => {
      if (!acp) throw new Error("ACP not connected");
      try {
        const folder = cwdRef.current;
        const response = await acp.newSession({ cwd: folder, mcpServers: [] });
        // Add session to our tracking
        const newSession: Session = {
          id: response.sessionId,
          agentId: selectedAgentId,
          agentName: agentName,
          cwd: folder,
          createdAt: new Date(),
          lastActiveAt: new Date(),
        };
        createdSessionsRef.current.add(response.sessionId);
        setSessions((prev) => [...prev, newSession]);
        markSessionLive(selectedAgentId, response.sessionId);
        setActiveSessionId(response.sessionId as SessionId);
        return response;
      } catch (error) {
        // Some agents need a sign-in before the first session: let the user pick how
        if (
          error instanceof JsonRpcError &&
          error.code === AUTH_REQUIRED_CODE &&
          liveAuthMethods.length > 0
        ) {
          setIsAuthOpen(true);
          return undefined;
        }
        console.error("New session error:", error);
        throw error;
      }
    }, [acp, selectedAgentId, agentName, liveAuthMethods, markSessionLive, setActiveSessionId]),
  );

  // session/load replays the whole conversation and can take several seconds
  const [reopeningSessionId, setReopeningSessionId] = useState<string | null>(null);
  const acpRef = useRef(acp);
  acpRef.current = acp;

  const [executeResume, isResuming, resumeError] = useAsync(
    useCallback(
      async (sessionId: string) => {
        const connection = acp;
        if (!liveSessionIds.has(sessionId)) setReopeningSessionId(sessionId);
        try {
          await ensureSessionLive(sessionId);
        } catch (error) {
          // Switching agents mid-load closes the connection and rejects the request;
          // that is the user moving on, not a failure worth reporting
          if (acpRef.current !== connection) return;
          throw error;
        } finally {
          setReopeningSessionId((current) => (current === sessionId ? null : current));
        }
        if (acpRef.current !== connection) return;
        setSessions((prev) =>
          prev.map((s) => (s.id === sessionId ? { ...s, lastActiveAt: new Date() } : s)),
        );
        setActiveSessionId(sessionId as SessionId);
      },
      [acp, liveSessionIds, ensureSessionLive, setActiveSessionId],
    ),
  );
  const reopeningSession = sessions.find((s) => s.id === reopeningSessionId);
  const reopeningLabel = reopeningSession?.title ?? reopeningSessionId?.slice(0, 16);

  // Back on an agent: reopen the session that was active when the user left it,
  // once initialize has confirmed the agent can reload sessions
  const restoringRef = useRef<{ agentId: string; sessionId: string } | null>(null);
  useEffect(() => {
    const sessionId = pendingRestoreRef.current;
    if (!sessionId || !liveCapabilities?.loadSession) return;
    pendingRestoreRef.current = null;
    restoringRef.current = { agentId: selectedAgentId, sessionId };
    void executeResume(sessionId);
  }, [liveCapabilities, executeResume, selectedAgentId]);

  // A session that cannot be reopened (deleted behind the demo's back, say) is forgotten, so every
  // reload does not fail on it again
  useEffect(() => {
    const trying = restoringRef.current;
    if (!trying) return;
    if (resumeError) {
      forgetLastSession(trying.agentId, trying.sessionId);
      delete lastSessionByAgentRef.current[trying.agentId];
      restoringRef.current = null;
    } else if (activeSessionId === trying.sessionId) {
      restoringRef.current = null;
    }
  }, [resumeError, activeSessionId]);

  // Delete sessions one by one on the agent (when it supports session/delete) and forget them locally.
  // Stops at the first failure so the list still shows what was not deleted.
  const [executeDelete, isDeleting, deleteError] = useAsync(
    useCallback(
      async (sessionIds: string[]) => {
        if (!acp) throw new Error("ACP not connected");
        const canClose = !!liveCapabilities?.sessionCapabilities?.close;
        const canDelete = !!liveCapabilities?.sessionCapabilities?.delete;
        for (const sessionId of sessionIds) {
          // Stop any running work before the session disappears
          if (canClose && liveSessionIds.has(sessionId) && acp.closeSession) {
            await acp.closeSession({ sessionId });
          }
          if (canDelete && acp.deleteSession) {
            await acp.deleteSession({ sessionId });
          } else {
            dismissSessionId(sessionId);
          }

          setSessions((prev) => prev.filter((s) => s.id !== sessionId));
          setLiveSessionIdsByAgent((prev) => {
            const current = prev[selectedAgentId];
            if (!current) return prev;
            const next = new Set(current);
            next.delete(sessionId);
            return { ...prev, [selectedAgentId]: next };
          });
          clearNotifications(sessionId as SessionId);
          if (activeSessionId === sessionId) setActiveSessionId(null);
          for (const [agentId, lastId] of Object.entries(lastSessionByAgentRef.current)) {
            if (lastId !== sessionId) continue;
            delete lastSessionByAgentRef.current[agentId];
            forgetLastSession(agentId, sessionId);
          }
          if (pendingRestoreRef.current === sessionId) pendingRestoreRef.current = null;
        }
      },
      [
        acp,
        liveCapabilities,
        liveSessionIds,
        activeSessionId,
        clearNotifications,
        setActiveSessionId,
        selectedAgentId,
      ],
    ),
  );

  const [executePrompt, _isPrompting, promptError] = useAsync(
    useCallback(
      async (text: string, images: PromptImage[] = []) => {
        if (!acp || !activeSessionId) throw new Error("ACP not connected or no active session");
        // A reconnect (e.g. Disconnect → Connect) keeps the session selected but not alive
        await ensureSessionLive(activeSessionId);
        return acp.prompt({
          sessionId: activeSessionId,
          prompt: promptBlocks(text, images),
        });
      },
      [acp, activeSessionId, ensureSessionLive],
    ),
  );

  const [executeCancel, isCancelling, cancelError] = useAsync(
    useCallback(async () => {
      if (!acp || !activeSessionId) throw new Error("ACP not connected or no active session");
      return acp.cancel({ sessionId: activeSessionId });
    }, [acp, activeSessionId]),
  );

  const [executeSetMode, isSettingMode, setModeError] = useAsync(
    useCallback(
      async (modeId: string) => {
        if (!acp || !activeSessionId) throw new Error("ACP not connected or no active session");
        if (!("setSessionMode" in acp) || typeof acp.setSessionMode !== "function") {
          throw new Error("Agent does not support session modes");
        }
        return acp.setSessionMode({ sessionId: activeSessionId, modeId });
      },
      [acp, activeSessionId],
    ),
  );

  // Model, effort, fast mode... the agent answers with the updated set of options
  const [executeSetConfigOption, isSettingConfig, setConfigError] = useAsync(
    useCallback(
      async (configId: string, value: string | boolean) => {
        if (!acp || !activeSessionId) throw new Error("ACP not connected or no active session");
        if (!acp.setSessionConfigOption) {
          throw new Error("Agent does not support session config options");
        }
        return acp.setSessionConfigOption(
          typeof value === "boolean"
            ? { sessionId: activeSessionId, configId, type: "boolean", value }
            : { sessionId: activeSessionId, configId, value },
        );
      },
      [acp, activeSessionId],
    ),
  );

  // Agents with an allowlist only offer those models, and a session that starts on another
  // model is switched to the first allowed one (once per session, so a failure doesn't loop)
  const allowedModels = selectedAgent.allowedModels;
  const blockedModel = disallowedCurrentModel(sessionConfigOptions, allowedModels);
  const correctedSessionsRef = useRef(new Set<string>());
  useEffect(() => {
    const target = allowedModels?.[0];
    if (!blockedModel || !target || !activeSessionId) return;
    if (correctedSessionsRef.current.has(activeSessionId)) return;
    correctedSessionsRef.current.add(activeSessionId);
    void executeSetConfigOption("model", target).then((response) => {
      if (response) toast.info(`Model switched to ${target}`);
    });
  }, [blockedModel, allowedModels, activeSessionId, executeSetConfigOption]);

  // The agent the open session belongs to. State rather than a ref, so the effects below run again
  // once the session has been added: it can be opened a moment before it is in the list.
  const activeSessionAgentId = sessions.find((s) => s.id === activeSessionId)?.agentId;

  // What is on screen, for the next reload to come back to
  useEffect(() => {
    writeUiState({
      agentId: selectedAgentId,
      teamId: selectedTeamId,
      adwId: selectedAdwId,
      configId: selectedConfigId,
    });
  }, [selectedAgentId, selectedTeamId, selectedAdwId, selectedConfigId]);
  useEffect(() => {
    writeUiState({ view: otherView });
  }, [otherView]);
  useEffect(() => {
    if (!activeSessionId || !activeSessionAgentId) return;
    lastSessionByAgentRef.current[activeSessionAgentId] = activeSessionId;
    writeUiState({ lastSessionByAgent: { [activeSessionAgentId]: activeSessionId } });
  }, [activeSessionId, activeSessionAgentId]);

  // A dropped connection takes its agent process with it, so what the demo learned from that process
  // (what it supports, which sessions it had loaded) is stale. Only the user's own Disconnect forgot
  // it before; a drop on the bridge's side (an agent that crashed, the hub restarted) left it, and
  // the next prompt then skipped the `session/load` a fresh process needs.
  const connections = useAcpStore((s) => s.connections);
  useEffect(() => {
    const dropped = droppedAgentIds(connections, AGENT_CONFIGS, customWsUrl);
    if (dropped.length === 0) return;
    const forget = <T,>(prev: Record<string, T>) => {
      if (!dropped.some((id) => id in prev)) return prev;
      const next = { ...prev };
      for (const id of dropped) delete next[id];
      return next;
    };
    setLiveSessionIdsByAgent(forget);
    setLiveCapabilitiesByAgent(forget);
    setLiveAuthMethodsByAgent(forget);
  }, [connections, customWsUrl]);

  // Remember what the selected agent offers, so its choices can be shown with no session open
  useEffect(() => {
    if (!activeSessionId || !sessionConfigOptions || sessionConfigOptions.length === 0) return;
    // Only a session of the selected agent: during a switch the two can briefly disagree
    if (activeSessionAgentId !== selectedAgentId) return;
    const options = restrictModelOptions(sessionConfigOptions, allowedModels);
    setSeenOptions((prev) =>
      JSON.stringify(prev[selectedAgentId]) === JSON.stringify(options)
        ? prev
        : { ...prev, [selectedAgentId]: options },
    );
  }, [activeSessionId, activeSessionAgentId, sessionConfigOptions, selectedAgentId, allowedModels]);

  // A session this page just created starts with the agent's saved choices. Once per session, and
  // never for a resumed one, which keeps the model it was using.
  useEffect(() => {
    if (!activeSessionId || !sessionConfigOptions || isSettingConfig || blockedModel) return;
    if (!createdSessionsRef.current.has(activeSessionId)) return;
    if (appliedSavedRef.current.has(activeSessionId)) return;
    if (activeSessionAgentId !== selectedAgentId) return;
    appliedSavedRef.current.add(activeSessionId);
    const changes = configChangesToApply(
      restrictModelOptions(sessionConfigOptions, allowedModels),
      savedConfigs[selectedAgentId],
    );
    if (changes.length === 0) return;
    void (async () => {
      for (const change of changes) {
        try {
          await executeSetConfigOption(change.configId, change.value);
        } catch (error) {
          console.error("Applying the saved setting failed:", error);
          return;
        }
      }
    })();
  }, [
    activeSessionId,
    activeSessionAgentId,
    sessionConfigOptions,
    isSettingConfig,
    blockedModel,
    allowedModels,
    savedConfigs,
    selectedAgentId,
    executeSetConfigOption,
  ]);

  const handleConnect = async () => {
    try {
      await connect();
    } catch (error) {
      console.error("Connection failed:", error);
    }
  };

  const handlePermissionAccept = (opts: { optionId: string }) => {
    if (pendingPermission) {
      resolvePermission({ outcome: { outcome: "selected", optionId: opts.optionId } });
    }
  };

  const handleNewSession = async () => {
    await executeNewSession();
  };

  // A browser sign-in keeps authenticate pending until the user finishes it
  const handleAuthenticate = async (methodId: string) => {
    if (!acp) return;
    const connection = acp;
    setAuthPendingMethodId(methodId);
    try {
      await acp.authenticate({ methodId });
      if (acpRef.current !== connection) return;
      setIsAuthOpen(false);
      await executeNewSession();
    } catch (error) {
      if (acpRef.current === connection) toast.error(prettyError(error));
    } finally {
      setAuthPendingMethodId(null);
    }
  };

  // Bumped on send so the timeline follows the user's own message even when scrolled up
  const [scrollRequest, setScrollRequest] = useState(0);

  // Only an agent that says it takes images gets them (the Software Factory saves them as files)
  const acceptsImages = liveCapabilities?.promptCapabilities?.image === true;
  const sentImages = acceptsImages ? promptImages : [];

  const handleAddImages = async (files: File[]) => {
    const { accepted, rejected } = acceptImageFiles(promptImages.length, files);
    for (const line of rejected) toast.error(line);
    try {
      const read = await Promise.all(accepted.map(readPromptImage));
      setPromptImages((prev) => [...prev, ...read]);
    } catch (error) {
      toast.error(`Could not read the image: ${error instanceof Error ? error.message : error}`);
    }
  };

  const handlePrompt = async () => {
    if (!activeSessionId || (!promptText.trim() && sentImages.length === 0)) return;
    if (blockedModel) {
      toast.error(`${blockedModel} is not allowed for ${agentName}. Pick another model.`);
      return;
    }
    setScrollRequest((n) => n + 1);

    const response = await executePrompt(promptText, sentImages);
    if (response) {
      console.log("Prompt response:", response);
      setPromptText(""); // Clear the input after successful prompt
      setPromptImages([]);
    }
  };

  const handleCancel = async () => {
    if (!activeSessionId) return;

    const response = await executeCancel();
    if (response) {
      console.log("Cancel response:", response);
    }
  };

  const handleResumeSession = async (sessionId: string) => {
    await executeResume(sessionId);
  };

  const handleAgentChange = (agentId: string) => {
    if (activeSessionId) {
      lastSessionByAgentRef.current[selectedAgentId] = activeSessionId;
      writeUiState({ lastSessionByAgent: { [selectedAgentId]: activeSessionId } });
    }
    setSelectedAgentId(agentId);
    // The hook will restore the agent's session if it has a live connection,
    // but clear immediately to avoid a frame of stale data.
    setActiveSessionId(null);
  };

  // Picking a team switches to the team agent, and applies the team once a session exists
  const handleTeamChange = (teamId: string) => {
    setSelectedTeamId(teamId);
    if (selectedAgentId !== TEAM_AGENT_ID) {
      handleAgentChange(TEAM_AGENT_ID);
    } else if (activeSessionId) {
      void executeSetConfigOption(TEAM_CONFIG_ID, teamId);
    }
  };

  // A new session (or a reconnect) starts on the agent's first team; restore the picked one
  useEffect(() => {
    if (selectedAgentId !== TEAM_AGENT_ID || !activeSessionId || isSettingConfig) return;
    if (!teamToApply(sessionConfigOptions, selectedTeamId)) return;
    void executeSetConfigOption(TEAM_CONFIG_ID, selectedTeamId);
  }, [
    selectedAgentId,
    activeSessionId,
    sessionConfigOptions,
    selectedTeamId,
    isSettingConfig,
    executeSetConfigOption,
  ]);

  // Picking an ADW or a config switches to the factory agent, and applies the pick once a
  // session exists; mirrors handleTeamChange, just for two independent config options
  const handleAdwChange = (adwId: string) => {
    setSelectedAdwId(adwId);
    if (selectedAgentId !== FACTORY_AGENT_ID) {
      handleAgentChange(FACTORY_AGENT_ID);
    } else if (activeSessionId) {
      void executeSetConfigOption(ADW_CONFIG_ID, adwId);
    }
  };

  const handleConfigChange = (configId: string) => {
    setSelectedConfigId(configId);
    if (selectedAgentId !== FACTORY_AGENT_ID) {
      handleAgentChange(FACTORY_AGENT_ID);
    } else if (activeSessionId) {
      void executeSetConfigOption(CONFIG_CONFIG_ID, configId);
    }
  };

  // A new session (or a reconnect) starts on the agent's default ADW/config; restore the picked
  // ones. The two options are independent, so each is checked and applied on its own.
  useEffect(() => {
    if (selectedAgentId !== FACTORY_AGENT_ID || !activeSessionId || isSettingConfig) return;
    const adw = adwToApply(sessionConfigOptions, selectedAdwId);
    if (adw) {
      void executeSetConfigOption(ADW_CONFIG_ID, adw);
      return;
    }
    const config = configToApply(sessionConfigOptions, selectedConfigId);
    if (config) void executeSetConfigOption(CONFIG_CONFIG_ID, config);
  }, [
    selectedAgentId,
    activeSessionId,
    sessionConfigOptions,
    selectedAdwId,
    selectedConfigId,
    isSettingConfig,
    executeSetConfigOption,
  ]);

  // Only the selected agent's sessions can be resumed over the current connection
  // Only the selected folder's sessions: "Clear all" below is then this folder's, not every folder's
  const agentSessions = sessions
    .filter((s) => s.agentId === selectedAgentId && (!s.cwd || sameFolder(s.cwd, cwd)))
    .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime());

  // Confirmed by the AlertDialog in the sidebar
  const handleClearAllSessions = async () => {
    await executeDelete(agentSessions.map((s) => s.id));
  };

  const handleDeleteSession = async (sessionId: string) => {
    await executeDelete([sessionId]);
  };

  const handleSlashCommand = (commandName: string) => {
    setPromptText((prev) => `${prev}/${commandName} `);
  };

  // Legacy `modes` (Claude Code) first; agents like OpenCode only send a "mode" config option
  const configMode =
    sessionMode && sessionMode.availableModes.length > 1
      ? undefined
      : modeFromConfigOptions(sessionConfigOptions);
  const composerMode = configMode?.state ?? sessionMode;

  const handleSetSessionMode = async (modeId: string) => {
    if (configMode) {
      await executeSetConfigOption(configMode.configId, modeId);
      return;
    }
    const response = await executeSetMode(modeId);
    if (response) {
      console.log("Session mode changed:", response);
    }
  };

  // Surface failed actions as toasts; each error object is reported once
  const actionError =
    newSessionError ||
    resumeError ||
    deleteError ||
    promptError ||
    cancelError ||
    setModeError ||
    setConfigError;
  useEffect(() => {
    if (actionError) toast.error(prettyError(actionError));
  }, [actionError]);

  // The sheet shows this session's saved history joined, by turn id, to what this tab holds, so a
  // reload keeps the turns that came before it
  const { history: savedHistory } = useSessionHistory(activeSessionId);
  const observed = useMemo(
    () => mergeSessionView(savedHistory, { sessionUsage, turnUsages, turnTimings }),
    [savedHistory, sessionUsage, turnUsages, turnTimings],
  );

  const isConnected = connectionState.status === "connected" && !!acp;
  // The hook already narrows turnTimings to the active session
  const isAgentWorking = activeSessionId ? openTurnIndex(turnTimings) !== -1 : false;

  // Claude Code answers `/context` without calling the model. Asked as an aside, so the question
  // and its report stay out of the chat and the turn records. Only a session this tab is
  // connected to can be asked.
  const savedReportsRef = useRef(new Map<string, string>());
  const askContext = useCallback(async () => {
    if (!activeSessionId) throw new Error("No active session");
    const { text } = await ask({
      sessionId: activeSessionId,
      prompt: [{ type: "text", text: "/context" }],
    });
    // Saved beside a reading of the window, so a reloaded tab and the dashboard can show the
    // last report without asking; the same report as last time is not saved again
    const report = parseContextReport(text);
    const key = JSON.stringify(report);
    if (report && savedReportsRef.current.get(activeSessionId) !== key) {
      savedReportsRef.current.set(activeSessionId, key);
      getObservabilityReporter().push([
        contextReportRow(
          {
            sessionId: activeSessionId,
            connectionUrl: wsUrl,
            model: currentModel(sessionConfigOptions),
            effort: currentEffort(sessionConfigOptions),
            usage: sessionUsage,
          },
          agentForUrl(wsUrl, customWsUrl),
          report,
        ),
      ]);
    }
    return text;
  }, [ask, activeSessionId, wsUrl, customWsUrl, sessionConfigOptions, sessionUsage]);
  const contextProbe = useMemo(
    () =>
      selectedAgentId === "claude" &&
      isConnected &&
      activeSessionId &&
      liveSessionIds.has(activeSessionId)
        ? { ask: askContext, busy: isAgentWorking }
        : null,
    [selectedAgentId, isConnected, activeSessionId, liveSessionIds, askContext, isAgentWorking],
  );

  const handleDisconnect = useCallback(
    (url?: string) => {
      const targetUrl = url ?? wsUrl;
      if (!targetUrl) return;
      disconnect(targetUrl);
      const targetAgent = AGENT_CONFIGS.find(
        (a) => (a.id === "custom" ? customWsUrl : a.wsUrl) === targetUrl,
      );
      if (targetAgent) {
        setLiveSessionIdsByAgent((prev) => {
          const next = { ...prev };
          delete next[targetAgent.id];
          return next;
        });
        setLiveCapabilitiesByAgent((prev) => {
          const next = { ...prev };
          delete next[targetAgent.id];
          return next;
        });
        setLiveAuthMethodsByAgent((prev) => {
          const next = { ...prev };
          delete next[targetAgent.id];
          return next;
        });
      }
    },
    [disconnect, wsUrl, customWsUrl],
  );

  // A team's members report their work separately from the supervisor's own conversation
  const teammates = useMemo(() => teammateStates(notifications), [notifications]);

  // Agents that encode effort in the model id get a separate model select and effort slider
  const allowedConfigOptions = activeSessionId
    ? restrictModelOptions(sessionConfigOptions ?? [], allowedModels)
    : null;
  const modelSettingsOptions =
    allowedConfigOptions && selectedAgent.effortInModelId
      ? splitModelEffort(allowedConfigOptions)
      : allowedConfigOptions;
  const handleModelSettingChange = (configId: string, value: string | boolean) => {
    const change =
      allowedConfigOptions && selectedAgent.effortInModelId
        ? resolveModelEffortChange(allowedConfigOptions, configId, value)
        : { configId, value };
    void executeSetConfigOption(change.configId, change.value);
    // The choice carries over to this agent's next new session
    setSavedConfigFor(selectedAgentId, change.configId, change.value);
  };

  // What the config modal shows for an agent: the open session's options for the selected agent,
  // otherwise the options it last offered with its saved choices in place
  const modelConfigFor = (agentId: string): AgentModelConfig => {
    if (agentId === selectedAgentId && isConnected && modelSettingsOptions) {
      return {
        options: modelSettingsOptions,
        live: true,
        onChange: handleModelSettingChange,
        disabled: isSettingConfig,
      };
    }
    const agent = AGENT_CONFIGS.find((a) => a.id === agentId);
    const seen = seenOptions[agentId];
    if (!agent || !seen || seen.length === 0) {
      return { options: null, live: false, onChange: () => {}, disabled: true };
    }
    const shown = withSavedValues(seen, savedConfigs[agentId]);
    return {
      options: agent.effortInModelId ? splitModelEffort(shown) : shown,
      live: false,
      onChange: (configId, value) => {
        const change = agent.effortInModelId
          ? resolveModelEffortChange(shown, configId, value)
          : { configId, value };
        setSavedConfigFor(agentId, change.configId, change.value);
      },
      disabled: false,
    };
  };

  return (
    <SidebarProvider
      className="h-full"
      style={{ "--sidebar-width": "20rem" } as React.CSSProperties}
    >
      <AppSidebar
        agents={AGENT_CONFIGS}
        selectedAgent={selectedAgent}
        onAgentChange={handleAgentChange}
        teamPicker={{
          teams: TEAMS,
          selectedTeamId,
          onTeamChange: handleTeamChange,
          active: selectedAgentId === TEAM_AGENT_ID,
          disabled: isSettingConfig,
        }}
        factoryPicker={{
          adws: FACTORY_ADWS,
          selectedAdwId,
          onAdwChange: handleAdwChange,
          configs: FACTORY_CONFIGS,
          selectedConfigId,
          onConfigChange: handleConfigChange,
          active: selectedAgentId === FACTORY_AGENT_ID,
          disabled: isSettingConfig,
        }}
        customWsUrl={customWsUrl}
        onCustomWsUrlChange={setCustomWsUrl}
        cwd={cwd}
        folderByAgent={folderByAgent}
        onCwdChange={setCwdFor}
        onCwdCheckingChange={setFolderChecking}
        wsUrl={wsUrl}
        connectionState={connectionState}
        onConnect={handleConnect}
        onDisconnect={handleDisconnect}
        activeView={activeView}
        onViewChange={setActiveView}
        guardianFlagged={guardian.flaggedCount}
        pendingPermissionUrls={pendingPermissionUrls}
        allSessions={sessions}
        sessions={
          isConnected
            ? {
                sessions: agentSessions,
                activeSessionId,
                liveSessionIds,
                canReload: liveCapabilities ? !!liveCapabilities.loadSession : null,
                onNewSession: handleNewSession,
                isCreatingSession: isCreatingSession || folderChecking,
                onResume: handleResumeSession,
                isResuming,
                onDelete: handleDeleteSession,
                onClearAll: handleClearAllSessions,
                isDeleting,
                pendingPermissionSessionId: pendingPermission?.sessionId ?? null,
              }
            : null
        }
        modelConfigFor={modelConfigFor}
      />

      <SidebarInset className="min-w-0 overflow-hidden">
        {activeView === "observability" ? (
          <ObservabilityPage
            sessions={sessions}
            activeSessionId={activeSessionId}
            onSelectSession={(id) => handleResumeSession(id)}
            onBackToChat={() => setActiveView("chat")}
          />
        ) : activeView === "guardian" ? (
          <GuardianView guardian={guardian} onBackToChat={() => setActiveView("chat")} />
        ) : activeView === "newio" ? (
          <NewioView
            route={newioRoute ?? { page: "conversations", conversationId: null }}
            onNavigate={navigateNewio}
          />
        ) : activeView === "kanban" ? (
          <KanbanView
            route={kanbanRoute ?? { page: "board", cardId: null }}
            onNavigate={navigateKanban}
            onBackToChat={() => setActiveView("chat")}
          />
        ) : activeView === "software-factory" ? (
          <SoftwareFactoryView
            activeSessionId={activeSessionId}
            route={factoryRoute ?? { page: "runs" }}
            onNavigate={navigateFactory}
            onBackToChat={() => setActiveView("chat")}
          />
        ) : (
          <>
            <ChatHeader
              agentName={selectedAgent.name}
              messageCount={notifications.length}
              sessionLabel={activeSessionId ? `${activeSessionId.slice(0, 16)}…` : null}
              sessionFolder={
                activeSessionId
                  ? (sessions.find((s) => s.id === activeSessionId)?.cwd ?? cwd)
                  : null
              }
              reopeningLabel={reopeningSessionId ? (reopeningLabel ?? null) : null}
              onClearChat={() =>
                activeSessionId && clearNotifications(activeSessionId as SessionId)
              }
              canClearChat={!!activeSessionId}
              hasActivity={notifications.length > 0 || observed.turnTimings.length > 0}
              sessionUsage={observed.sessionUsage}
              turnUsages={observed.turnUsages}
              turnTimings={observed.turnTimings}
              sessionId={activeSessionId}
              contextProbe={contextProbe}
              onOpenDashboard={() => setActiveView("observability")}
            />

            <div className="flex min-h-0 flex-1">
              <div className="flex min-w-0 flex-1 flex-col">
                <NotificationTimeline
                  notifications={notifications}
                  maxItems={200}
                  isAgentWorking={isAgentWorking}
                  reopeningLabel={reopeningSessionId ? (reopeningLabel ?? "session") : null}
                  resetKey={`${selectedAgentId}:${activeSessionId ?? ""}`}
                  scrollRequest={scrollRequest}
                  emptyDescription={
                    !isConnected
                      ? `Connect to ${selectedAgent.name} to start seeing activity`
                      : activeSessionId
                        ? "Send a message to get started"
                        : "Start or resume a session from the sidebar"
                  }
                />

                {/* Narrow windows have no room beside the chat, so the team sits above the composer */}
                <TeammatesPanel
                  teammates={teammates}
                  className="max-h-64 shrink-0 border-t lg:hidden"
                />

                {(pendingPermission || (isConnected && activeSessionId)) && (
                  <div className="shrink-0 space-y-3 border-t bg-background px-3 py-3 sm:px-6">
                    {pendingPermission && (
                      <div className="mx-auto w-full max-w-3xl">
                        <PermissionRequest
                          request={pendingPermission}
                          onSelect={handlePermissionAccept}
                        />
                      </div>
                    )}
                    {isConnected && activeSessionId && (
                      <ChatComposer
                        value={promptText}
                        onChange={setPromptText}
                        onSend={handlePrompt}
                        onCancel={handleCancel}
                        isPrompting={isAgentWorking}
                        isCancelling={isCancelling}
                        availableCommands={availableCommands}
                        onInsertCommand={handleSlashCommand}
                        sessionMode={composerMode}
                        onSetMode={handleSetSessionMode}
                        isSettingMode={isSettingMode || isSettingConfig}
                        acceptsImages={acceptsImages}
                        images={promptImages}
                        onAddImages={(files) => void handleAddImages(files)}
                        onRemoveImage={(id) =>
                          setPromptImages((prev) => prev.filter((image) => image.id !== id))
                        }
                      />
                    )}
                  </div>
                )}
              </div>

              <TeammatesPanel
                teammates={teammates}
                className="hidden w-96 shrink-0 border-l lg:flex"
              />
            </div>
          </>
        )}
      </SidebarInset>

      <AuthDialog
        agentName={selectedAgent.name}
        methods={liveAuthMethods}
        open={isAuthOpen}
        onOpenChange={setIsAuthOpen}
        onSelect={(methodId) => void handleAuthenticate(methodId)}
        pendingMethodId={authPendingMethodId}
      />
    </SidebarProvider>
  );
}

export function renderAcpDemo() {
  const container = document.getElementById("acp-demo");
  if (container) {
    const root = createRoot(container);
    root.render(
      <ThemeProvider defaultTheme="system" storageKey="use-acp-demo-theme">
        <AcpDemo />
        <Toaster richColors closeButton />
      </ThemeProvider>,
    );
  }
}

function prettyError(error: unknown): string {
  if (error instanceof JsonRpcError) {
    const data: unknown = error.data;
    // A wrapped plain Error carries its stack trace as data; the message reads better
    if (typeof data === "string") return data.includes("\n    at ") ? error.message : data;
    // Agents usually put the useful part in data.details (e.g. "Session not found")
    if (data && typeof data === "object" && "details" in data && typeof data.details === "string") {
      return `${error.message}: ${data.details}`;
    }
    // ...or in data.message (Antigravity)
    if (data && typeof data === "object" && "message" in data && typeof data.message === "string") {
      return `${error.message}: ${data.message}`;
    }
    return data === undefined ? error.message : `${error.message}: ${JSON.stringify(data)}`;
  }
  return error instanceof Error ? error.message : String(error);
}
