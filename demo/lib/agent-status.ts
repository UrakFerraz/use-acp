export interface AgentStatus {
  isLive: boolean;
  isWaiting: boolean;
  hasOpenTurn: boolean;
  hasError: boolean;
}

export interface AgentStatusTone {
  label: string;
  /** Tailwind classes for the avatar's status badge */
  className: string;
}

/**
 * The one status an agent's avatar badge shows. A pending approval wins over an error, an error
 * over a turn in flight, and a turn in flight over just being connected.
 */
export function agentStatusTone({
  isLive,
  isWaiting,
  hasOpenTurn,
  hasError,
}: AgentStatus): AgentStatusTone {
  if (isWaiting) return { label: "Waiting for approval", className: "bg-yellow-400 animate-pulse" };
  if (hasError) return { label: "Error", className: "bg-destructive" };
  if (hasOpenTurn) return { label: "Processing", className: "bg-orange-500 animate-pulse" };
  if (isLive) return { label: "Connected", className: "bg-emerald-500" };
  return { label: "Not connected", className: "bg-muted-foreground/60" };
}
