import type { UsageUpdate } from "@agentclientprotocol/sdk";
import { Eraser } from "lucide-react";
import { ContextButton } from "@/components/context-button";
import { ObservabilitySheet } from "@/components/observability-sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { contextPercent } from "@/lib/usage";
import { displayFolder } from "@/lib/workspace-folder";
import type { TurnTiming, TurnUsage } from "../../src/state/types.js";
import type { ContextProbe } from "../hooks/use-claude-context.js";
import { useSessionWindows } from "../hooks/use-session-windows.js";

export function ChatHeader({
  agentName,
  messageCount,
  sessionLabel,
  sessionFolder,
  reopeningLabel,
  onClearChat,
  canClearChat,
  hasActivity,
  sessionUsage,
  turnUsages,
  turnTimings,
  sessionId,
  contextProbe,
  onOpenDashboard,
}: {
  agentName: string;
  messageCount: number;
  sessionLabel: string | null;
  /** The folder the active session works in, so it is always clear where the agent is acting */
  sessionFolder: string | null;
  reopeningLabel: string | null;
  onClearChat: () => void;
  canClearChat: boolean;
  hasActivity: boolean;
  sessionUsage: UsageUpdate | null;
  turnUsages: TurnUsage[];
  turnTimings: TurnTiming[];
  sessionId: string | null;
  /** How to ask the session for its `/context` report; null when its agent has none to give */
  contextProbe: ContextProbe | null;
  onOpenDashboard?: () => void;
}) {
  // One request for both buttons: how many windows the session spans and how full its own is
  const saved = useSessionWindows(sessionId);
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur sm:px-4">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-sm font-semibold">{agentName}</h2>
          <Badge variant="secondary" className="shrink-0">
            {messageCount}
          </Badge>
        </div>
        {reopeningLabel ? (
          <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <Spinner className="size-3 shrink-0" />
            <span className="truncate">Reopening "{reopeningLabel}"…</span>
          </p>
        ) : (
          <p className="truncate text-xs text-muted-foreground" title={sessionFolder ?? undefined}>
            {sessionLabel ? `Session ${sessionLabel}` : "No active session"}
            {sessionLabel && sessionFolder ? ` · ${displayFolder(sessionFolder, null, 32)}` : ""}
          </p>
        )}
      </div>
      <ContextButton
        live={sessionId ? { sessionId, agentName, sessionUsage, turnUsages, turnTimings } : null}
        // The live reading is the freshest; a reloaded tab has none until the agent speaks again
        percent={contextPercent(sessionUsage) ?? saved?.rootPercent ?? null}
        probe={contextProbe}
      />
      <ObservabilitySheet
        saved={saved}
        sessionUsage={sessionUsage}
        turnUsages={turnUsages}
        turnTimings={turnTimings}
        agentName={agentName}
        sessionId={sessionId}
        hasActivity={hasActivity}
        onOpenDashboard={onOpenDashboard}
      />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="sm" onClick={onClearChat} disabled={!canClearChat}>
            <Eraser />
            <span className="hidden sm:inline">Clear chat</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>Clear this session's messages</TooltipContent>
      </Tooltip>
    </header>
  );
}
