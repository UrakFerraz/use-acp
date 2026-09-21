import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import {
  BarChart3,
  ChevronRight,
  CircleAlert,
  Copy,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Terminal,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AgentCard, type AgentStatus } from "@/components/agent-card";
import { AgentConfigDialog } from "@/components/agent-config-dialog";
import { ModeToggle } from "@/components/mode-toggle";
import { type ConfigValue, ModelSettings } from "@/components/model-settings";
import { TeamSelector } from "@/components/team-selector";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarRail,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { WorkspaceFolder } from "@/components/workspace-folder";
import type { AgentConfig, Session } from "@/lib/agents";
import { cn } from "@/lib/utils";
import { useAcpStore } from "../../src/state/atoms.js";
import { openTurnIndex } from "../../src/state/timing.js";
import type { ConnectionState, SessionId } from "../../src/state/types.js";
import type { TeamSpec } from "../teams-acp/teams.ts";

const STATUS_BADGE = {
  connected: { variant: "success", label: "Connected" },
  connecting: { variant: "warning", label: "Connecting" },
  error: { variant: "destructive", label: "Error" },
  disconnected: { variant: "secondary", label: "Disconnected" },
} as const;

export interface SessionsProps {
  sessions: Session[];
  activeSessionId: string | null;
  liveSessionIds: Set<string>;
  // null until initialize answers
  canReload: boolean | null;
  onNewSession: () => void;
  isCreatingSession: boolean;
  onResume: (sessionId: string) => void;
  isResuming: boolean;
  onDelete: (sessionId: string) => void;
  onClearAll: () => void;
  isDeleting: boolean;
  pendingPermissionSessionId?: string | null;
}

export interface ModelSettingsProps {
  // null while connected without an active session
  configOptions: SessionConfigOption[] | null;
  onChange: (configId: string, value: ConfigValue) => void;
  isUpdating: boolean;
}

export function AppSidebar({
  agents,
  selectedAgent,
  onAgentChange,
  teamPicker,
  customWsUrl,
  onCustomWsUrlChange,
  wsUrl,
  connectionState,
  onConnect,
  onDisconnect,
  activeView,
  onViewChange,
  sessions,
  modelSettings,
  pendingPermissionUrls = [],
  allSessions = [],
  cwd,
  folderByAgent,
  onCwdChange,
  onCwdCheckingChange,
}: {
  agents: AgentConfig[];
  selectedAgent: AgentConfig;
  onAgentChange: (agentId: string) => void;
  teamPicker: {
    teams: TeamSpec[];
    selectedTeamId: string;
    onTeamChange: (teamId: string) => void;
    active: boolean;
    disabled: boolean;
  };
  customWsUrl: string;
  onCustomWsUrlChange: (url: string) => void;
  wsUrl: string;
  connectionState: ConnectionState;
  onConnect: () => void;
  onDisconnect: (url?: string) => void;
  // View mode
  activeView: "chat" | "observability";
  onViewChange: (view: "chat" | "observability") => void;
  // Only present while connected
  sessions: SessionsProps | null;
  // Only present while connected
  modelSettings: ModelSettingsProps | null;
  pendingPermissionUrls?: string[];
  allSessions?: Session[];
  cwd: string;
  /** Each agent's workspace folder, for its card */
  folderByAgent: Record<string, string>;
  onCwdChange: (cwd: string) => void;
  onCwdCheckingChange?: (checking: boolean) => void;
}) {
  const { status, error } = connectionState;
  const badge = STATUS_BADGE[status];
  const connections = useAcpStore((s) => s.connections);
  const turnTimings = useAcpStore((s) => s.turnTimings);

  const [configAgentId, setConfigAgentId] = useState<string | null>(null);
  const configAgent = agents.find((agent) => agent.id === configAgentId) ?? null;

  const urlOf = (agent: AgentConfig) => (agent.id === "custom" ? customWsUrl : agent.wsUrl);
  const statusOf = (agent: AgentConfig): AgentStatus => ({
    isLive: connections[urlOf(agent)]?.state.status === "connected",
    isWaiting: pendingPermissionUrls.includes(urlOf(agent)),
    hasOpenTurn: allSessions.some(
      (s) => s.agentId === agent.id && openTurnIndex(turnTimings[s.id as SessionId] ?? []) !== -1,
    ),
  });

  return (
    <Sidebar>
      <SidebarHeader className="border-b">
        <div className="flex items-center gap-2 px-1 py-1">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Terminal className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 leading-tight">
            <h1 className="truncate text-sm font-semibold">Agents Villa</h1>
            <p className="truncate text-xs text-muted-foreground">
              Multi-agent · by{" "}
              <a
                href="https://github.com/UrakFerraz"
                className="underline-offset-4 hover:text-foreground hover:underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                Urak
              </a>
            </p>
          </div>
          <ModeToggle />
        </div>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup className="pb-1">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={activeView === "chat"}
                onClick={() => onViewChange("chat")}
              >
                <MessageSquare className="size-4" />
                <span>Chat</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={activeView === "observability"}
                onClick={() => onViewChange("observability")}
              >
                <BarChart3 className="size-4" />
                <span>Observability</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Agent</SidebarGroupLabel>
          <SidebarGroupContent className="space-y-3 px-2">
            <div className="space-y-1.5">
              {agents.map((agent) => {
                const status = statusOf(agent);
                const selected = agent.id === selectedAgent.id;
                return (
                  <AgentCard
                    key={agent.id}
                    agent={agent}
                    selected={selected}
                    status={status}
                    folder={folderByAgent[agent.id] ?? cwd}
                    onSelect={() => onAgentChange(agent.id)}
                    onConfigure={() => setConfigAgentId(agent.id)}
                    onDisconnect={
                      status.isLive && !selected ? () => onDisconnect(urlOf(agent)) : undefined
                    }
                  />
                );
              })}
            </div>

            <WorkspaceFolder
              // Remounted per agent, so a draft, an error or a check in flight never carries over
              key={selectedAgent.id}
              label={`Workspace Folder · ${selectedAgent.name}`}
              value={cwd}
              onApply={onCwdChange}
              onCheckingChange={onCwdCheckingChange}
            />

            {modelSettings && (
              <>
                <SidebarSeparator className="mx-0" />
                {modelSettings.configOptions ? (
                  <ModelSettings
                    configOptions={modelSettings.configOptions}
                    onChange={modelSettings.onChange}
                    disabled={modelSettings.isUpdating}
                  />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Start a session to choose the model and effort.
                  </p>
                )}
              </>
            )}
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Agents Teams</SidebarGroupLabel>
          <SidebarGroupContent className="px-2">
            <TeamSelector {...teamPicker} />
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Connection</SidebarGroupLabel>
          <SidebarGroupContent className="space-y-3 px-2">
            <div className="flex items-center justify-between gap-2">
              <Badge variant={badge.variant}>
                <span
                  className={cn(
                    "size-1.5 rounded-full bg-current",
                    status === "connecting" && "animate-pulse",
                  )}
                />
                {badge.label}
              </Badge>
              {status === "connected" ? (
                <Button size="sm" variant="outline" onClick={() => onDisconnect()}>
                  Disconnect
                </Button>
              ) : (
                <Button size="sm" onClick={onConnect} disabled={status === "connecting"}>
                  {status === "connecting" && <Spinner />}
                  {status === "connecting"
                    ? "Connecting"
                    : status === "error"
                      ? "Retry"
                      : "Connect"}
                </Button>
              )}
            </div>
            {error && (
              <Alert variant="destructive" className="px-3 py-2">
                <CircleAlert />
                <AlertTitle className="text-xs">Connection failed</AlertTitle>
                <AlertDescription className="text-xs break-words">{error}</AlertDescription>
              </Alert>
            )}
          </SidebarGroupContent>
        </SidebarGroup>

        {sessions && (
          <>
            <SidebarSeparator />
            <SessionsGroup agentName={selectedAgent.name} {...sessions} />
          </>
        )}
      </SidebarContent>

      <SidebarFooter className="border-t">
        <RunCommand agent={selectedAgent} />
      </SidebarFooter>
      <SidebarRail />
      <AgentConfigDialog
        agent={configAgent}
        wsUrl={configAgent ? urlOf(configAgent) : wsUrl}
        customWsUrl={customWsUrl}
        onCustomWsUrlChange={onCustomWsUrlChange}
        onClose={() => setConfigAgentId(null)}
      />
    </Sidebar>
  );
}

function SessionsGroup({
  agentName,
  sessions,
  activeSessionId,
  liveSessionIds,
  canReload,
  onNewSession,
  isCreatingSession,
  onResume,
  isResuming,
  onDelete,
  onClearAll,
  isDeleting,
  pendingPermissionSessionId,
}: SessionsProps & { agentName: string }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const count = sessions.length;
  const turnTimings = useAcpStore((s) => s.turnTimings);

  return (
    <SidebarGroup className="min-h-0 flex-1">
      <SidebarGroupLabel>Sessions</SidebarGroupLabel>
      {count > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarGroupAction className="right-10" aria-label="Session actions">
              <MoreHorizontal />
            </SidebarGroupAction>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              variant="destructive"
              disabled={isDeleting}
              onSelect={() => setConfirmOpen(true)}
            >
              <Trash2 />
              Clear all
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <SidebarGroupAction
        onClick={onNewSession}
        disabled={isCreatingSession}
        aria-label={`New session (${agentName})`}
        title={`New session (${agentName})`}
      >
        {isCreatingSession ? <Spinner /> : <Plus />}
      </SidebarGroupAction>

      <SidebarGroupContent>
        <SidebarMenu>
          {count === 0 && canReload === null && (
            <>
              <SidebarMenuSkeleton showIcon />
              <SidebarMenuSkeleton showIcon />
            </>
          )}
          {count === 0 && canReload !== null && (
            <SidebarMenuItem>
              <SidebarMenuButton onClick={onNewSession} disabled={isCreatingSession}>
                <Plus />
                <span>Start a new session</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          {sessions.map((session) => {
            const isActive = session.id === activeSessionId;
            const isWaiting = pendingPermissionSessionId === session.id;
            const hasTurn = openTurnIndex(turnTimings[session.id as SessionId] ?? []) !== -1;
            const hint = isActive
              ? null
              : liveSessionIds.has(session.id)
                ? null
                : canReload === null
                  ? "connecting"
                  : canReload
                    ? "reload"
                    : "ended";
            return (
              <SidebarMenuItem key={session.id}>
                <SidebarMenuButton
                  size="lg"
                  isActive={isActive}
                  disabled={isResuming || isDeleting || canReload === null}
                  onClick={() => onResume(session.id)}
                  className="pr-8"
                >
                  <MessageSquare />
                  <div className="grid min-w-0 flex-1 leading-tight">
                    <span className="truncate text-xs font-medium">
                      {session.title ?? `${session.id.slice(0, 16)}…`}
                    </span>
                    <span className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
                      {session.lastActiveAt.toLocaleTimeString()}
                      {isActive && <span className="size-1.5 rounded-full bg-success" />}
                      {isWaiting ? (
                        <span
                          className="size-1.5 rounded-full bg-amber-500 animate-pulse"
                          title="Waiting for permission"
                        />
                      ) : hasTurn ? (
                        <Spinner className="size-2.5" />
                      ) : null}
                      {hint && (
                        <Badge variant="outline" className="px-1 py-0 text-[10px]">
                          {hint}
                        </Badge>
                      )}
                    </span>
                  </div>
                </SidebarMenuButton>
                <SidebarMenuAction
                  showOnHover
                  aria-label="Delete session"
                  title="Delete session"
                  disabled={isDeleting || isResuming}
                  onClick={() => onDelete(session.id)}
                  className="hover:text-destructive"
                >
                  <Trash2 />
                </SidebarMenuAction>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {count} session{count === 1 ? "" : "s"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              All sessions for {agentName} will be removed. Agents that support session/delete also
              delete them on their side. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={onClearAll}
            >
              Delete all
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SidebarGroup>
  );
}

function RunCommand({ agent }: { agent: AgentConfig }) {
  const port = agent.id === "custom" ? null : agent.wsUrl.match(/:(\d+)/)?.[1];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(agent.command);
      toast.success("Command copied");
    } catch {
      toast.error("Could not copy to the clipboard");
    }
  };

  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
        <ChevronRight
          className="size-3.5 transition-transform group-data-[state=open]:rotate-90"
          aria-hidden="true"
        />
        Run {agent.name}
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 px-2 pt-2">
        <div className="relative">
          <pre className="max-h-40 overflow-auto rounded-md border bg-background p-2 pr-9 font-mono text-[11px] whitespace-pre-wrap break-all">
            {agent.command}
          </pre>
          <Button
            variant="ghost"
            size="icon-xs"
            className="absolute top-1.5 right-1.5"
            onClick={copy}
            aria-label="Copy command"
          >
            <Copy />
          </Button>
        </div>
        {port && (
          <p className="text-[11px] text-warning">Make sure the agent listens on port {port}.</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
