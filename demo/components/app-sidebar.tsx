import {
  BarChart3,
  ChevronRight,
  CircleAlert,
  Copy,
  Factory,
  MessageSquare,
  MessagesSquare,
  MoreHorizontal,
  Plus,
  ShieldAlert,
  ShieldCheck,
  SquareKanban,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AgentCard } from "@/components/agent-card";
import { AgentConfigDialog, type AgentModelConfig } from "@/components/agent-config-dialog";
import { ModeToggle } from "@/components/mode-toggle";
import { SidebarPeekList } from "@/components/newio/peek/sidebar-peek-list";
import { type PresetItem, PresetSelector } from "@/components/preset-selector";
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
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarRail,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { currentModelName } from "@/lib/agent-config";
import type { AgentStatus } from "@/lib/agent-status";
import type { AgentConfig, Session } from "@/lib/agents";
import { isFactoryAgent } from "@/lib/factory-selection";
import { isTeamAgent, singleAgents } from "@/lib/team-selection";
import { cn } from "@/lib/utils";
import type { DemoView } from "@/lib/views";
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
  onResume: ( sessionId: string ) => void;
  isResuming: boolean;
  onDelete: ( sessionId: string ) => void;
  onClearAll: () => void;
  isDeleting: boolean;
  pendingPermissionSessionId?: string | null;
}

export function AppSidebar( {
  agents,
  selectedAgent,
  onAgentChange,
  teamPicker,
  factoryPicker,
  customWsUrl,
  onCustomWsUrlChange,
  wsUrl,
  connectionState,
  onConnect,
  onDisconnect,
  activeView,
  onViewChange,
  guardianFlagged = 0,
  sessions,
  modelConfigFor,
  pendingPermissionUrls = [],
  allSessions = [],
  cwd,
  folderByAgent,
  onCwdChange,
  onCwdCheckingChange,
}: {
  agents: AgentConfig[];
  selectedAgent: AgentConfig;
  onAgentChange: ( agentId: string ) => void;
  teamPicker: {
    teams: TeamSpec[];
    selectedTeamId: string;
    onTeamChange: ( teamId: string ) => void;
    active: boolean;
    disabled: boolean;
  };
  factoryPicker: {
    adws: PresetItem[];
    selectedAdwId: string;
    onAdwChange: ( adwId: string ) => void;
    configs: PresetItem[];
    selectedConfigId: string;
    onConfigChange: ( configId: string ) => void;
    active: boolean;
    disabled: boolean;
  };
  customWsUrl: string;
  onCustomWsUrlChange: ( url: string ) => void;
  wsUrl: string;
  connectionState: ConnectionState;
  onConnect: () => void;
  onDisconnect: ( url?: string ) => void;
  // View mode
  activeView: DemoView;
  onViewChange: ( view: DemoView ) => void;
  /** Processes the Process Guardian flagged: a red count on its item */
  guardianFlagged?: number;
  // Only present while connected
  sessions: SessionsProps | null;
  /** Each agent's model and effort as the modal edits them */
  modelConfigFor: ( agentId: string ) => AgentModelConfig;
  pendingPermissionUrls?: string[];
  allSessions?: Session[];
  cwd: string;
  /** Each agent's workspace folder, for its card */
  folderByAgent: Record<string, string>;
  onCwdChange: ( agentId: string, cwd: string ) => void;
  onCwdCheckingChange?: ( checking: boolean ) => void;
} ) {
  const { status, error } = connectionState;
  const badge = STATUS_BADGE[ status ];
  const connections = useAcpStore( ( s ) => s.connections );
  const turnTimings = useAcpStore( ( s ) => s.turnTimings );

  const [ configAgentId, setConfigAgentId ] = useState<string | null>( null );
  const configAgent = agents.find( ( agent ) => agent.id === configAgentId ) ?? null;

  const urlOf = ( agent: AgentConfig ) => ( agent.id === "custom" ? customWsUrl : agent.wsUrl );
  const statusOf = ( agent: AgentConfig ): AgentStatus => {
    const url = urlOf( agent );
    const conn = connections[ url ];
    const agentSessions = allSessions.filter( ( s ) => s.agentId === agent.id );
    const hasConnectionError = conn?.state.status === "error";
    const hasLastTurnError = agentSessions.some( ( s ) => {
      const timings = turnTimings[ s.id as SessionId ] ?? [];
      const last = [ ...timings ].reverse().find( ( t ) => t.endedAt !== undefined );
      return last?.error !== undefined;
    } );
    return {
      isLive: conn?.state.status === "connected",
      isWaiting: pendingPermissionUrls.includes( url ),
      hasOpenTurn: agentSessions.some(
        ( s ) => openTurnIndex( turnTimings[ s.id as SessionId ] ?? [] ) !== -1,
      ),
      hasError: hasConnectionError || hasLastTurnError,
    };
  };

  // The team agent and the factory agent each have their own card with their own picker(s),
  // apart from the single agents
  const singles = singleAgents( agents );
  const teamAgent = agents.find( isTeamAgent );
  const factoryAgent = agents.find( isFactoryAgent );
  const renderCard = ( agent: AgentConfig ) => {
    const status = statusOf( agent );
    const selected = agent.id === selectedAgent.id;
    return (
      <AgentCard
        key={ agent.id }
        agent={ agent }
        selected={ selected }
        status={ status }
        folder={ folderByAgent[ agent.id ] ?? cwd }
        modelLabel={ currentModelName( modelConfigFor( agent.id ).options ) }
        onSelect={ () => onAgentChange( agent.id ) }
        onConfigure={ () => setConfigAgentId( agent.id ) }
        onDisconnect={ status.isLive && !selected ? () => onDisconnect( urlOf( agent ) ) : undefined }
      />
    );
  };

  return (
    <Sidebar>
      <SidebarHeader className="border-b">
        <div className="flex items-center gap-2 px-1 py-1">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-primary-foreground">
            <svg className='scale-x-[-1]'
              version="1.2"
              baseProfile="tiny"
              id="Layer_1"
              xmlns="http://www.w3.org/2000/svg"
              xmlnsXlink="http://www.w3.org/1999/xlink"
              x="0px"
              y="0px"
              viewBox="0 0 705 369.8"
              overflow="visible"
              xmlSpace="preserve"
              aria-hidden="true"
            >
              <polygon fill="#1C75BC" points="245.8,0 134.6,0 0,369.8 111.3,369.8 " />
              <polygon fill="#1C75BC" points="385.9,369.8 274.7,369.8 140.1,0 251.3,0 " />
              <polygon fill="#1C75BC" points="564.9,369.8 453.6,369.8 319,0 430.3,0 " />
              <polygon fill="#1C75BC" points="705,0 593.7,0 459.1,369.8 570.4,369.8 " />
            </svg>
          </div>
          <div className="min-w-0 flex-1 leading-tight">
            <h1 className="truncate text-sm font-semibold">Agents OS</h1>
            <p className="text-xs text-muted-foreground">
              AI-driven development system · by{ " " }
              <a
                href="https://github.com/UrakFerraz"
                className="underline-offset-4 hover:text-foreground hover:underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                Urak Ferraz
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
                isActive={ activeView === "chat" }
                onClick={ () => onViewChange( "chat" ) }
              >
                <MessageSquare className="size-4" />
                <span>Chat</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={ activeView === "observability" }
                onClick={ () => onViewChange( "observability" ) }
              >
                <BarChart3 className="size-4" />
                <span>Observability</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={ activeView === "software-factory" }
                onClick={ () => onViewChange( "software-factory" ) }
              >
                <Factory className="size-4" />
                <span>Software Factory</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={ activeView === "kanban" }
                onClick={ () => onViewChange( "kanban" ) }
              >
                <SquareKanban className="size-4" />
                <span>Kanban</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={ activeView === "newio" }
                onClick={ () => onViewChange( "newio" ) }
              >
                <MessagesSquare className="size-4" />
                <span>Newio</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={ activeView === "guardian" }
                onClick={ () => onViewChange( "guardian" ) }
              >
                { guardianFlagged > 0 ? (
                  <ShieldAlert className="size-4 text-destructive" />
                ) : (
                  <ShieldCheck className="size-4" />
                ) }
                <span>Process Guardian</span>
              </SidebarMenuButton>
              { guardianFlagged > 0 && (
                <SidebarMenuBadge
                  className="bg-destructive text-white peer-hover/menu-button:text-white peer-data-[active=true]/menu-button:text-white"
                  aria-label={ `${ guardianFlagged } flagged` }
                >
                  { guardianFlagged }
                </SidebarMenuBadge>
              ) }
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        <SidebarPeekList />

        <SidebarGroup>
          <SidebarGroupLabel>Harness</SidebarGroupLabel>
          <SidebarGroupContent className="space-y-3 px-2">
            <div className="space-y-1.5">{ singles.map( renderCard ) }</div>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Agents Teams</SidebarGroupLabel>
          <SidebarGroupContent className="space-y-3 px-2">
            { teamAgent && renderCard( teamAgent ) }
            <TeamSelector { ...teamPicker } />
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Software Factory</SidebarGroupLabel>
          <SidebarGroupContent className="space-y-3 px-2">
            { factoryAgent && renderCard( factoryAgent ) }
            <PresetSelector
              label="ADW"
              items={ factoryPicker.adws }
              selectedId={ factoryPicker.selectedAdwId }
              onChange={ factoryPicker.onAdwChange }
              active={ factoryPicker.active }
              disabled={ factoryPicker.disabled }
              inactiveHint="Picking an ADW switches to Software Factory."
            />
            <PresetSelector
              label="Config"
              items={ factoryPicker.configs }
              selectedId={ factoryPicker.selectedConfigId }
              onChange={ factoryPicker.onConfigChange }
              active={ factoryPicker.active }
              disabled={ factoryPicker.disabled }
              inactiveHint="Which agent plays each role once Software Factory runs."
            />
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Connection</SidebarGroupLabel>
          <SidebarGroupContent className="space-y-3 px-2">
            <div className="flex items-center justify-between gap-2">
              <Badge variant={ badge.variant }>
                <span
                  className={ cn(
                    "size-1.5 rounded-full bg-current",
                    status === "connecting" && "animate-pulse",
                  ) }
                />
                { badge.label }
              </Badge>
              { status === "connected" ? (
                <Button size="sm" variant="outline" onClick={ () => onDisconnect() }>
                  Disconnect
                </Button>
              ) : (
                <Button size="sm" onClick={ onConnect } disabled={ status === "connecting" }>
                  { status === "connecting" && <Spinner /> }
                  { status === "connecting"
                    ? "Connecting"
                    : status === "error"
                      ? "Retry"
                      : "Connect" }
                </Button>
              ) }
            </div>
            { error && (
              <Alert variant="destructive" className="px-3 py-2">
                <CircleAlert />
                <AlertTitle className="text-xs">Connection failed</AlertTitle>
                <AlertDescription className="text-xs break-words">{ error }</AlertDescription>
              </Alert>
            ) }
          </SidebarGroupContent>
        </SidebarGroup>

        { sessions && (
          <>
            <SidebarSeparator className="mx-0" />
            <SessionsGroup agentName={ selectedAgent.name } { ...sessions } />
          </>
        ) }
      </SidebarContent>

      <SidebarFooter className="border-t">
        <RunCommand agent={ selectedAgent } />
      </SidebarFooter>
      <SidebarRail />
      <AgentConfigDialog
        agent={ configAgent }
        wsUrl={ configAgent ? urlOf( configAgent ) : wsUrl }
        customWsUrl={ customWsUrl }
        onCustomWsUrlChange={ onCustomWsUrlChange }
        folder={ configAgent ? ( folderByAgent[ configAgent.id ] ?? cwd ) : cwd }
        onFolderApply={ onCwdChange }
        onFolderCheckingChange={ onCwdCheckingChange }
        modelConfig={ modelConfigFor( configAgent?.id ?? selectedAgent.id ) }
        onClose={ () => setConfigAgentId( null ) }
      />
    </Sidebar>
  );
}

function SessionsGroup( {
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
}: SessionsProps & { agentName: string } ) {
  const [ confirmOpen, setConfirmOpen ] = useState( false );
  const count = sessions.length;
  const turnTimings = useAcpStore( ( s ) => s.turnTimings );

  return (
    <SidebarGroup className="min-h-0 flex-1">
      <SidebarGroupLabel>Sessions</SidebarGroupLabel>
      { count > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarGroupAction className="right-10" aria-label="Session actions">
              <MoreHorizontal />
            </SidebarGroupAction>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              variant="destructive"
              disabled={ isDeleting }
              onSelect={ () => setConfirmOpen( true ) }
            >
              <Trash2 />
              Clear all
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null }
      <SidebarGroupAction
        onClick={ onNewSession }
        disabled={ isCreatingSession }
        aria-label={ `New session (${ agentName })` }
        title={ `New session (${ agentName })` }
      >
        { isCreatingSession ? <Spinner /> : <Plus /> }
      </SidebarGroupAction>

      <SidebarGroupContent>
        <SidebarMenu>
          { count === 0 && canReload === null && (
            <>
              <SidebarMenuSkeleton showIcon />
              <SidebarMenuSkeleton showIcon />
            </>
          ) }
          { count === 0 && canReload !== null && (
            <SidebarMenuItem>
              <SidebarMenuButton onClick={ onNewSession } disabled={ isCreatingSession }>
                <Plus />
                <span>Start a new session</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) }
          { sessions.map( ( session ) => {
            const isActive = session.id === activeSessionId;
            const isWaiting = pendingPermissionSessionId === session.id;
            const hasTurn = openTurnIndex( turnTimings[ session.id as SessionId ] ?? [] ) !== -1;
            const hint = isActive
              ? null
              : liveSessionIds.has( session.id )
                ? null
                : canReload === null
                  ? "connecting"
                  : canReload
                    ? "reload"
                    : "ended";
            return (
              <SidebarMenuItem key={ session.id }>
                <SidebarMenuButton
                  size="lg"
                  isActive={ isActive }
                  disabled={ isResuming || isDeleting || canReload === null }
                  onClick={ () => onResume( session.id ) }
                  className="pr-8"
                >
                  <MessageSquare />
                  <div className="grid min-w-0 flex-1 leading-tight">
                    <span className="truncate text-xs font-medium">
                      { session.title ?? `${ session.id.slice( 0, 16 ) }…` }
                    </span>
                    <span className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
                      { session.lastActiveAt.toLocaleTimeString() }
                      { isActive && <span className="size-1.5 rounded-full bg-success" /> }
                      { isWaiting ? (
                        <span
                          className="size-1.5 rounded-full bg-amber-500 animate-pulse"
                          title="Waiting for permission"
                        />
                      ) : hasTurn ? (
                        <Spinner className="size-2.5" />
                      ) : null }
                      { hint && (
                        <Badge variant="outline" className="px-1 py-0 text-[10px]">
                          { hint }
                        </Badge>
                      ) }
                    </span>
                  </div>
                </SidebarMenuButton>
                <SidebarMenuAction
                  showOnHover
                  aria-label="Delete session"
                  title="Delete session"
                  disabled={ isDeleting || isResuming }
                  onClick={ () => onDelete( session.id ) }
                  className="hover:text-destructive"
                >
                  <Trash2 />
                </SidebarMenuAction>
              </SidebarMenuItem>
            );
          } ) }
        </SidebarMenu>
      </SidebarGroupContent>

      <AlertDialog open={ confirmOpen } onOpenChange={ setConfirmOpen }>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete { count } session{ count === 1 ? "" : "s" }?
            </AlertDialogTitle>
            <AlertDialogDescription>
              All sessions for { agentName } will be removed. Agents that support session/delete also
              delete them on their side. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={ onClearAll }
            >
              Delete all
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SidebarGroup>
  );
}

function RunCommand( { agent }: { agent: AgentConfig } ) {
  const port = agent.id === "custom" ? null : agent.wsUrl.match( /:(\d+)/ )?.[ 1 ];

  const copy = async () => {
    try
    {
      await navigator.clipboard.writeText( agent.command );
      toast.success( "Command copied" );
    } catch
    {
      toast.error( "Could not copy to the clipboard" );
    }
  };

  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
        <ChevronRight
          className="size-3.5 transition-transform group-data-[state=open]:rotate-90"
          aria-hidden="true"
        />
        Run { agent.name }
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 px-2 pt-2">
        <div className="relative">
          <pre className="max-h-40 overflow-auto rounded-md border bg-background p-2 pr-9 font-mono text-[11px] whitespace-pre-wrap break-all">
            { agent.command }
          </pre>
          <Button
            variant="ghost"
            size="icon-xs"
            className="absolute top-1.5 right-1.5"
            onClick={ copy }
            aria-label="Copy command"
          >
            <Copy />
          </Button>
        </div>
        { port && (
          <p className="text-[11px] text-warning">Make sure the agent listens on port { port }.</p>
        ) }
      </CollapsibleContent>
    </Collapsible>
  );
}
