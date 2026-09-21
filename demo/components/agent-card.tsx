import { Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { AgentConfig } from "@/lib/agents";
import { cn } from "@/lib/utils";
import { displayFolder } from "@/lib/workspace-folder";

export function AgentStatusDot({
  isLive,
  isWaiting,
  hasOpenTurn,
}: {
  isLive: boolean;
  isWaiting: boolean;
  hasOpenTurn: boolean;
}) {
  if (isWaiting) {
    return (
      <span
        className="size-2 shrink-0 rounded-full bg-amber-500 animate-pulse"
        title="Waiting for permission"
      />
    );
  }
  if (hasOpenTurn) {
    return <Spinner className="size-2.5 shrink-0 text-primary" />;
  }
  if (isLive) {
    return <span className="size-2 shrink-0 rounded-full bg-emerald-500" title="Connected" />;
  }
  return (
    <span className="size-2 shrink-0 rounded-full bg-muted-foreground/40" title="Not connected" />
  );
}

export interface AgentStatus {
  isLive: boolean;
  isWaiting: boolean;
  hasOpenTurn: boolean;
}

/**
 * One agent at a glance: its state, where it works and, when known, its model. The card selects
 * the agent; the gear opens its settings without selecting it, and a live agent that is not the
 * selected one can be disconnected from here.
 */
export function AgentCard({
  agent,
  selected,
  status,
  folder,
  modelLabel,
  onSelect,
  onConfigure,
  onDisconnect,
}: {
  agent: AgentConfig;
  selected: boolean;
  status: AgentStatus;
  folder: string;
  modelLabel?: string | null;
  onSelect: () => void;
  onConfigure: () => void;
  /** Offered only for a live agent that is not the selected one */
  onDisconnect?: () => void;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-1 rounded-lg border bg-background p-1 transition-colors",
        selected ? "border-primary/60 bg-sidebar-accent" : "hover:bg-sidebar-accent/60",
      )}
    >
      <button
        type="button"
        aria-label={`Select ${agent.name}`}
        aria-pressed={selected}
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AgentStatusDot {...status} />
        <span className="grid min-w-0 flex-1 leading-tight">
          <span className="truncate text-xs font-medium">{agent.name}</span>
          <span className="truncate font-mono text-[11px] text-muted-foreground" title={folder}>
            {displayFolder(folder, null, 28)}
          </span>
          {modelLabel && (
            <span className="truncate text-[11px] text-muted-foreground" title={modelLabel}>
              {modelLabel}
            </span>
          )}
        </span>
      </button>
      {onDisconnect && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="h-6 shrink-0 px-1.5 text-[11px] text-muted-foreground hover:text-destructive"
          onClick={onDisconnect}
        >
          Disconnect
        </Button>
      )}
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        className="shrink-0 text-muted-foreground"
        aria-label={`Configure ${agent.name}`}
        onClick={onConfigure}
      >
        <Settings />
      </Button>
    </div>
  );
}
