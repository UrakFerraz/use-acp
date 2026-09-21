import {
  ArrowLeft,
  BarChart3,
  Coins,
  Database,
  Layers,
  Sparkles,
  Timer,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Session } from "@/lib/agents";
import {
  contextLevel,
  formatCost,
  formatDuration,
  formatTimestamp,
  formatTokenCount,
  globalMetrics as rollUp,
  sessionAggregates,
} from "@/lib/usage";
import { cn } from "@/lib/utils";
import { useAcpStore } from "../../src/state/atoms.js";
import type { SessionId, TurnUsage } from "../../src/state/types.js";

interface ObservabilityDashboardProps {
  sessions: Session[];
  activeSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onBackToChat: () => void;
}

const LEVEL_BAR = {
  ok: "bg-success",
  warn: "bg-warning",
  critical: "bg-destructive",
} as const;

export function ObservabilityDashboard({
  sessions,
  activeSessionId,
  onSelectSession,
  onBackToChat,
}: ObservabilityDashboardProps) {
  const sessionUsageMap = useAcpStore((s) => s.sessionUsage);
  const turnUsagesMap = useAcpStore((s) => s.turnUsages);
  const turnTimingsMap = useAcpStore((s) => s.turnTimings);
  const clearUsageData = useAcpStore((s) => s.clearUsageData);

  // The dashboard's whole point is the cross-agent view; `selectedAgentId` only seeds the
  // picker's label, it must not silently hide every other agent's sessions on open.
  const [agentFilter, setAgentFilter] = useState<string>("all");
  const [inspectedSessionId, setInspectedSessionId] = useState<string | null>(
    activeSessionId ?? (sessions[0]?.id || null),
  );

  // Follow the chat: opening the dashboard after switching sessions used to leave the
  // inspector pinned to whichever session happened to be active when it first mounted.
  useEffect(() => {
    if (activeSessionId) setInspectedSessionId(activeSessionId);
  }, [activeSessionId]);

  const sessionStats = useMemo(
    () => sessionAggregates(sessions, sessionUsageMap, turnUsagesMap, turnTimingsMap),
    [sessions, sessionUsageMap, turnUsagesMap, turnTimingsMap],
  );

  const filteredSessions = useMemo(() => {
    if (agentFilter === "all") return sessionStats;
    return sessionStats.filter((s) => s.agentId === agentFilter);
  }, [sessionStats, agentFilter]);

  const globalMetrics = useMemo(() => rollUp(sessionStats), [sessionStats]);

  const inspectedTurns: TurnUsage[] = inspectedSessionId
    ? turnUsagesMap[inspectedSessionId as SessionId] || []
    : [];

  const inspectedSession = sessionStats.find((s) => s.sessionId === inspectedSessionId);

  // Distinct agent options for filtering
  const agentOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sessions) {
      if (s.agentId && s.agentName) {
        map.set(s.agentId, s.agentName);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [sessions]);

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-background">
      {/* Header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b bg-background/95 px-4 backdrop-blur sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBackToChat}
            className="gap-1.5 -ml-2 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
            <span>Chat</span>
          </Button>
          <Separator orientation="vertical" className="h-4" />
          <div className="flex items-center gap-2">
            <BarChart3 className="size-5 text-primary" />
            <h1 className="text-sm font-semibold tracking-tight sm:text-base">
              Observability Dashboard
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {agentOptions.length > 0 && (
            <Select value={agentFilter} onValueChange={setAgentFilter}>
              <SelectTrigger className="h-8 w-36 text-xs">
                <SelectValue placeholder="All Agents" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Agents</SelectItem>
                {agentOptions.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agent.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <AlertDialog>
            <Tooltip>
              <TooltipTrigger asChild>
                <AlertDialogTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                    <span className="hidden sm:inline">Reset Telemetry</span>
                  </Button>
                </AlertDialogTrigger>
              </TooltipTrigger>
              <TooltipContent>Clear accumulated token metrics</TooltipContent>
            </Tooltip>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Reset telemetry?</AlertDialogTitle>
                <AlertDialogDescription>
                  Token counts, costs and context readings are only held in memory, so clearing them
                  cannot be undone. The conversations themselves are left alone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                {inspectedSessionId && (
                  <AlertDialogAction
                    onClick={() => clearUsageData(inspectedSessionId as SessionId)}
                  >
                    This session
                  </AlertDialogAction>
                )}
                <AlertDialogAction onClick={() => clearUsageData()}>
                  All {sessionStats.length} sessions
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </header>

      {/* Main Content Area */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
          {/* Top KPI Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground sm:text-sm">
                  Total Tokens
                </CardTitle>
                <Sparkles className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-xl font-bold tabular-nums sm:text-2xl">
                  {formatTokenCount(globalMetrics.totalTokens)}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  In: {formatTokenCount(globalMetrics.inputTokens)} · Out:{" "}
                  {formatTokenCount(globalMetrics.outputTokens)}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground sm:text-sm">
                  Cumulative Cost
                </CardTitle>
                <Coins className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-xl font-bold tabular-nums sm:text-2xl">
                  {formatCost(globalMetrics.totalCost) ??
                    (Object.keys(globalMetrics.costsByCurrency).length > 1 ? "Mixed" : "—")}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {Object.keys(globalMetrics.costsByCurrency).length > 1
                    ? Object.entries(globalMetrics.costsByCurrency)
                        .map(([currency, amount]) => `${amount.toFixed(4)} ${currency}`)
                        .join(" · ")
                    : "Across reported ACP sessions"}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground sm:text-sm">
                  Peak Context
                </CardTitle>
                <Layers className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-xl font-bold tabular-nums sm:text-2xl">
                  {globalMetrics.maxContextPercent === null
                    ? "—"
                    : `${globalMetrics.maxContextPercent}%`}
                </div>
                {globalMetrics.maxContextPercent === null ? (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    No agent reported a context window
                  </p>
                ) : (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        LEVEL_BAR[contextLevel(globalMetrics.maxContextPercent)],
                      )}
                      style={{ width: `${Math.min(globalMetrics.maxContextPercent, 100)}%` }}
                    />
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground sm:text-sm">
                  Median Turn
                </CardTitle>
                <Timer className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-xl font-bold tabular-nums sm:text-2xl">
                  {formatDuration(globalMetrics.medianLatencyMs) ?? "—"}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {globalMetrics.toolCalls} tool calls
                  {globalMetrics.errors > 0 && ` · ${globalMetrics.errors} failed`}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground sm:text-sm">
                  Cache Efficiency
                </CardTitle>
                <Database className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-xl font-bold tabular-nums sm:text-2xl">
                  {globalMetrics.cacheEfficiency}%
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {formatTokenCount(globalMetrics.cachedReadTokens)} cached read
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Sessions & Breakdown Table */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-sm font-semibold sm:text-base">
                    Sessions Telemetry
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Token usage, context window size, and reported cost per conversation session
                  </CardDescription>
                </div>
                <Badge variant="secondary">{filteredSessions.length} sessions</Badge>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b bg-muted/30 text-muted-foreground">
                      <th className="px-4 py-3 font-medium">Session</th>
                      <th className="px-4 py-3 font-medium">Agent</th>
                      <th className="px-4 py-3 text-right font-medium">Turns</th>
                      <th className="px-4 py-3 text-right font-medium">Input</th>
                      <th className="px-4 py-3 text-right font-medium">Output</th>
                      <th className="px-4 py-3 text-right font-medium">Total</th>
                      <th className="px-4 py-3 text-right font-medium">Context</th>
                      <th className="px-4 py-3 text-right font-medium">Cost</th>
                      <th className="px-4 py-3 text-right font-medium">Median turn</th>
                      <th className="px-4 py-3 text-right font-medium">Tools</th>
                      <th className="px-4 py-3 text-center font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSessions.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="py-8 text-center text-muted-foreground">
                          No session telemetry available yet. Start a session and send prompts to
                          track metrics.
                        </td>
                      </tr>
                    ) : (
                      filteredSessions.map((s) => {
                        const isSelected = s.sessionId === inspectedSessionId;
                        const isCurrentActive = s.sessionId === activeSessionId;

                        return (
                          <tr
                            key={s.sessionId}
                            onClick={() => setInspectedSessionId(s.sessionId)}
                            className={cn(
                              "cursor-pointer border-b transition-colors hover:bg-muted/50",
                              isSelected && "bg-muted/60 font-medium",
                            )}
                          >
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs">
                                  {s.title ? s.title : `${s.sessionId.slice(0, 14)}…`}
                                </span>
                                {isCurrentActive && (
                                  <Badge variant="outline" className="text-[10px] text-primary">
                                    active
                                  </Badge>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-muted-foreground">
                              {s.agentName || s.agentId || "Agent"}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">{s.turnsCount}</td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {formatTokenCount(s.inputTokens)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {formatTokenCount(s.outputTokens)}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold tabular-nums">
                              {formatTokenCount(s.totalTokens)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {s.contextPercent !== null ? `${s.contextPercent}%` : "—"}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {formatCost(s.cost) ?? "—"}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {formatDuration(s.latency.medianMs) ?? "—"}
                              {s.latency.errors > 0 && (
                                <Badge variant="destructive" className="ml-1.5 text-[10px]">
                                  {s.latency.errors}
                                </Badge>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {s.latency.toolCalls || "—"}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectSession(s.sessionId);
                                  onBackToChat();
                                }}
                              >
                                Open Chat
                              </Button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* Granular Turn Inspector for Inspected Session */}
          {inspectedSession && (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-sm font-semibold sm:text-base">
                      Turn Breakdown:{" "}
                      {inspectedSession.title || inspectedSession.sessionId.slice(0, 16)}…
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Step-by-step token utilization and reasoning tokens per prompt response
                    </CardDescription>
                  </div>
                  {inspectedTurns.length > 0 && (
                    <Badge variant="secondary">{inspectedTurns.length} turns completed</Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {inspectedTurns.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    No turn-level usage recorded for this session yet. Prompt completions with token
                    reports will appear here.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b bg-muted/20 text-muted-foreground">
                          <th className="px-4 py-2 text-left font-medium">Turn #</th>
                          <th className="px-4 py-2 text-left font-medium">Time</th>
                          <th className="px-4 py-2 text-right font-medium">Input</th>
                          <th className="px-4 py-2 text-right font-medium">Output</th>
                          <th className="px-4 py-2 text-right font-medium">Thought</th>
                          <th className="px-4 py-2 text-right font-medium">Cache Read</th>
                          <th className="px-4 py-2 text-right font-medium">Cache Write</th>
                          <th className="px-4 py-2 text-right font-medium">Total</th>
                          <th className="px-4 py-2 text-left font-medium">Stop Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {inspectedTurns.map((turn, index) => (
                          <tr key={turn.id} className="border-b last:border-b-0 hover:bg-muted/40">
                            <td className="px-4 py-2 font-medium tabular-nums">{index + 1}</td>
                            <td className="px-4 py-2 text-muted-foreground">
                              {formatTimestamp(turn.timestamp)}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatTokenCount(turn.usage.inputTokens)}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatTokenCount(turn.usage.outputTokens)}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatTokenCount(turn.usage.thoughtTokens ?? 0)}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatTokenCount(turn.usage.cachedReadTokens ?? 0)}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatTokenCount(turn.usage.cachedWriteTokens ?? 0)}
                            </td>
                            <td className="px-4 py-2 text-right font-semibold tabular-nums">
                              {formatTokenCount(turn.usage.totalTokens)}
                            </td>
                            <td className="px-4 py-2">
                              {turn.stopReason && (
                                <Badge variant="outline" className="text-[10px]">
                                  {turn.stopReason}
                                </Badge>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
