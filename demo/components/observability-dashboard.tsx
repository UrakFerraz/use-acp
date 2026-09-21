import {
  ArrowLeft,
  BarChart3,
  Coins,
  Database,
  Layers,
  RefreshCw,
  Sparkles,
  Timer,
  Trash2,
  WifiOff,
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
  aggregateFromRollup,
  mergeSessionView,
  overlayPending,
  type TurnRow,
  teammatesByTurn,
  turnRows,
  withKnownSessions,
} from "@/lib/observability-merge";
import {
  contextLevel,
  formatAgo,
  formatCost,
  formatDuration,
  formatTimestamp,
  formatTokenCount,
  globalMetrics as rollUp,
  sessionAggregates,
} from "@/lib/usage";
import { cn } from "@/lib/utils";
import type { GroupBy, SummaryResponse } from "../../backend/src/contract.ts";
import { useAcpStore } from "../../src/state/atoms.js";
import type { SessionId } from "../../src/state/types.js";
import {
  type HistoryStatus,
  useObservabilityHistory,
  usePendingRows,
} from "../hooks/use-observability-history.js";
import { useSessionHistory } from "../hooks/use-session-history.js";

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

const tokens = (value: number | undefined) => (value === undefined ? "—" : formatTokenCount(value));

/** One turn, and beneath a team turn the members whose tokens it already contains. */
function TurnInspectorRow({ turn, index }: { turn: TurnRow; index: number }) {
  const usage = turn.usage;
  return (
    <>
      <tr className="border-b last:border-b-0 hover:bg-muted/40">
        <td className="px-4 py-2 font-medium tabular-nums">{index + 1}</td>
        <td className="px-4 py-2 text-muted-foreground">{formatTimestamp(turn.timestamp)}</td>
        <td className="px-4 py-2 text-right tabular-nums">
          {formatDuration(turn.durationMs) ?? "—"}
        </td>
        <td className="px-4 py-2 text-right tabular-nums">{tokens(usage?.inputTokens)}</td>
        <td className="px-4 py-2 text-right tabular-nums">{tokens(usage?.outputTokens)}</td>
        <td className="px-4 py-2 text-right tabular-nums">
          {usage ? formatTokenCount(usage.thoughtTokens ?? 0) : "—"}
        </td>
        <td className="px-4 py-2 text-right tabular-nums">
          {usage ? formatTokenCount(usage.cachedReadTokens ?? 0) : "—"}
        </td>
        <td className="px-4 py-2 text-right tabular-nums">
          {usage ? formatTokenCount(usage.cachedWriteTokens ?? 0) : "—"}
        </td>
        <td className="px-4 py-2 text-right font-semibold tabular-nums">
          {tokens(usage?.totalTokens)}
        </td>
        <td className="px-4 py-2 text-right tabular-nums">{turn.toolCalls || "—"}</td>
        <td className="px-4 py-2">
          {turn.error ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="destructive" className="text-[10px]">
                  failed
                </Badge>
              </TooltipTrigger>
              <TooltipContent className="max-w-64">{turn.error}</TooltipContent>
            </Tooltip>
          ) : turn.interrupted ? (
            <Badge variant="outline" className="text-[10px]">
              interrupted
            </Badge>
          ) : (
            turn.stopReason && (
              <Badge variant="outline" className="text-[10px]">
                {turn.stopReason}
              </Badge>
            )
          )}
        </td>
      </tr>
      {turn.teammates.map((member) => (
        <tr key={member.id} className="border-b bg-muted/20 text-muted-foreground last:border-b-0">
          <td />
          <td className="px-4 py-1.5" colSpan={2}>
            ↳ {String(member.attributes.memberName ?? member.agentName ?? member.agentId)}
            {member.model ? ` · ${member.model}` : ""}
          </td>
          <td className="px-4 py-1.5 text-right tabular-nums">
            {tokens(member.inputTokens ?? undefined)}
          </td>
          <td className="px-4 py-1.5 text-right tabular-nums">
            {tokens(member.outputTokens ?? undefined)}
          </td>
          <td className="px-4 py-1.5 text-right tabular-nums">
            {tokens(member.thoughtTokens ?? undefined)}
          </td>
          <td className="px-4 py-1.5 text-right tabular-nums">
            {tokens(member.cachedReadTokens ?? undefined)}
          </td>
          <td className="px-4 py-1.5 text-right tabular-nums">
            {tokens(member.cachedWriteTokens ?? undefined)}
          </td>
          <td className="px-4 py-1.5 text-right tabular-nums">
            {tokens(member.totalTokens ?? undefined)}
          </td>
          <td colSpan={2} />
        </tr>
      ))}
    </>
  );
}

/** When the numbers were last fetched, a way to fetch them now, and a warning when they cannot be. */
function Freshness({
  status,
  lastUpdatedAt,
  onRefresh,
}: {
  status: HistoryStatus;
  lastUpdatedAt: number | null;
  onRefresh: () => void;
}) {
  // Re-render each second so "3s ago" keeps counting without the data changing
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const age = lastUpdatedAt === null ? null : formatAgo(now - lastUpdatedAt);

  return (
    <div className="flex items-center gap-1.5">
      {status === "offline" ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge variant="outline" className="gap-1 text-[10px] whitespace-nowrap text-warning">
              <WifiOff className="size-3" />
              Offline · this tab only
            </Badge>
          </TooltipTrigger>
          <TooltipContent className="max-w-64">
            The observability backend cannot be reached, so this shows only what this tab has seen
            since it loaded.{age ? ` The database was last read ${age}.` : ""}
          </TooltipContent>
        </Tooltip>
      ) : (
        <span className="hidden text-[11px] whitespace-nowrap text-muted-foreground xl:inline">
          {status === "loading" || age === null ? "Loading…" : `Updated ${age}`}
        </span>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground"
            onClick={onRefresh}
            aria-label="Refresh"
          >
            <RefreshCw className={cn("size-3.5", status === "loading" && "animate-spin")} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Refresh from the database</TooltipContent>
      </Tooltip>
    </div>
  );
}

const cost = (costs: Record<string, number>): string =>
  Object.entries(costs)
    .map(([currency, amount]) => formatCost({ amount, currency }))
    .filter((text): text is string => text !== null)
    .join(" · ") || "—";

/** Totals per agent or model, from the database. Tokens are "—" for agents that report none. */
function GroupBreakdown({
  summary,
  groupBy,
}: {
  summary: SummaryResponse;
  groupBy: Exclude<GroupBy, "session">;
}) {
  const noun = groupBy === "agent" ? "agent" : "model";
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-sm font-semibold capitalize sm:text-base">
              By {noun}
            </CardTitle>
            <CardDescription className="text-xs">
              Everything saved for the current filters, grouped by {noun}. Team turns count once;
              their teammates are shown in the turn inspector.
            </CardDescription>
          </div>
          <Badge variant="secondary">{summary.groups.length}</Badge>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b bg-muted/30 text-muted-foreground">
                <th className="px-4 py-3 font-medium capitalize">{noun}</th>
                <th className="px-4 py-3 text-right font-medium">Turns</th>
                <th className="px-4 py-3 text-right font-medium">Input</th>
                <th className="px-4 py-3 text-right font-medium">Output</th>
                <th className="px-4 py-3 text-right font-medium">Total</th>
                <th className="px-4 py-3 text-right font-medium">Cost</th>
                <th className="px-4 py-3 text-right font-medium">Median</th>
                <th className="px-4 py-3 text-right font-medium">p95</th>
                <th className="px-4 py-3 text-right font-medium">Tools</th>
                <th className="px-4 py-3 text-right font-medium">Failed</th>
              </tr>
            </thead>
            <tbody>
              {summary.groups.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-muted-foreground">
                    Nothing saved for these filters yet.
                  </td>
                </tr>
              ) : (
                summary.groups.map((g) => {
                  const reports = g.reportingTurns > 0;
                  return (
                    <tr key={String(g.key)} className="border-b last:border-b-0 hover:bg-muted/40">
                      <td className="px-4 py-3 font-medium">
                        {g.label ?? g.key ?? "No model reported"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{g.turns}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {reports ? formatTokenCount(g.inputTokens) : "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {reports ? formatTokenCount(g.outputTokens) : "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">
                        {reports ? formatTokenCount(g.totalTokens) : "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {cost(g.costsByCurrency)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatDuration(g.medianMs) ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatDuration(g.p95Ms) ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{g.toolCalls || "—"}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {g.errors > 0 ? (
                          <Badge variant="destructive" className="text-[10px]">
                            {g.errors}
                          </Badge>
                        ) : (
                          "—"
                        )}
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
  );
}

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
  const [modelFilter, setModelFilter] = useState<string>("all");
  const [groupBy, setGroupBy] = useState<GroupBy>("session");
  const [inspectedSessionId, setInspectedSessionId] = useState<string | null>(
    activeSessionId ?? (sessions[0]?.id || null),
  );

  // Follow the chat: opening the dashboard after switching sessions used to leave the
  // inspector pinned to whichever session happened to be active when it first mounted.
  useEffect(() => {
    if (activeSessionId) setInspectedSessionId(activeSessionId);
  }, [activeSessionId]);

  // History comes from the database. Anything this tab has not delivered yet is laid on top, and
  // when the backend is unreachable the dashboard shows only what this tab holds in memory.
  const filters = useMemo(
    () => ({
      agentId: agentFilter === "all" ? undefined : agentFilter,
      model: modelFilter === "all" ? undefined : modelFilter,
    }),
    [agentFilter, modelFilter],
  );
  const history = useObservabilityHistory({ ...filters, groupBy });
  const pending = usePendingRows();
  const online = history.status === "ok" && history.sessions !== null;

  const titleOf = useMemo(() => {
    const titles = new Map(sessions.map((s) => [s.id, s.title]));
    return (sessionId: string) => titles.get(sessionId);
  }, [sessions]);

  const liveStats = useMemo(
    () => sessionAggregates(sessions, sessionUsageMap, turnUsagesMap, turnTimingsMap),
    [sessions, sessionUsageMap, turnUsagesMap, turnTimingsMap],
  );

  const sessionStats = useMemo(() => {
    if (!online || !history.sessions) return liveStats;
    const saved = history.sessions.map((rollup) => aggregateFromRollup(rollup, titleOf));
    return withKnownSessions(overlayPending(saved, pending, filters, titleOf), sessions, filters);
  }, [online, history.sessions, liveStats, pending, filters, titleOf, sessions]);

  const filteredSessions = useMemo(() => {
    if (agentFilter === "all") return sessionStats;
    return sessionStats.filter((s) => s.agentId === agentFilter);
  }, [sessionStats, agentFilter]);

  // The cards describe what the filters select, the same rows the table lists
  const globalMetrics = useMemo(() => rollUp(filteredSessions), [filteredSessions]);

  // The inspected session: what the database saved, joined by turn id to what this tab holds
  const sessionHistory = useSessionHistory(inspectedSessionId);
  const inspectedRows = useMemo(() => {
    if (!inspectedSessionId) return [];
    const id = inspectedSessionId as SessionId;
    const view = mergeSessionView(sessionHistory.history, {
      sessionUsage: sessionUsageMap[id] ?? null,
      turnUsages: turnUsagesMap[id] ?? [],
      turnTimings: turnTimingsMap[id] ?? [],
    });
    return turnRows(
      view.turnUsages,
      view.turnTimings,
      teammatesByTurn(sessionHistory.history?.turns ?? []),
    );
  }, [inspectedSessionId, sessionHistory.history, sessionUsageMap, turnUsagesMap, turnTimingsMap]);

  const inspectedSession = sessionStats.find((s) => s.sessionId === inspectedSessionId);

  // Distinct agent options for filtering: everything the database has seen, else the demo's own
  const agentOptions = useMemo(() => {
    if (online && history.options) {
      return history.options.agents.map((a) => ({ id: a.id, name: a.name ?? a.id }));
    }
    const map = new Map<string, string>();
    for (const s of sessions) {
      if (s.agentId && s.agentName) {
        map.set(s.agentId, s.agentName);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [online, history.options, sessions]);
  const modelOptions = online && history.options ? history.options.models : [];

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
            <h1 className="text-sm font-semibold tracking-tight whitespace-nowrap sm:text-base">
              Observability Dashboard
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Freshness
            status={history.status}
            lastUpdatedAt={history.lastUpdatedAt}
            onRefresh={history.refresh}
          />

          <Select value={groupBy} onValueChange={(value) => setGroupBy(value as GroupBy)}>
            <SelectTrigger className="h-8 w-32 text-xs" aria-label="Group by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="session">By session</SelectItem>
              <SelectItem value="agent" disabled={!online}>
                By agent
              </SelectItem>
              <SelectItem value="model" disabled={!online}>
                By model
              </SelectItem>
            </SelectContent>
          </Select>

          {modelOptions.length > 0 && (
            <Select value={modelFilter} onValueChange={setModelFilter}>
              <SelectTrigger className="h-8 w-32 text-xs" aria-label="Model">
                <SelectValue placeholder="All Models" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Models</SelectItem>
                {modelOptions.map((model) => (
                  <SelectItem key={model} value={model}>
                    {model}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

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
              <TooltipContent>Clear what this tab holds in memory</TooltipContent>
            </Tooltip>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Reset telemetry?</AlertDialogTitle>
                <AlertDialogDescription>
                  This clears the token counts, costs and timings this tab holds in memory. What is
                  already saved to the database is kept, and shows again on the next refresh. The
                  conversations themselves are left alone.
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

          {online && groupBy !== "session" && history.summary && (
            <GroupBreakdown summary={history.summary} groupBy={groupBy} />
          )}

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
                      Every turn in this session, with its tokens where the agent reported them
                    </CardDescription>
                  </div>
                  {inspectedRows.length > 0 && (
                    <Badge variant="secondary">{inspectedRows.length} turns</Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {inspectedRows.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    No turns recorded for this session yet. Each finished prompt appears here.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b bg-muted/20 text-muted-foreground">
                          <th className="px-4 py-2 text-left font-medium">Turn #</th>
                          <th className="px-4 py-2 text-left font-medium">Time</th>
                          <th className="px-4 py-2 text-right font-medium">Duration</th>
                          <th className="px-4 py-2 text-right font-medium">Input</th>
                          <th className="px-4 py-2 text-right font-medium">Output</th>
                          <th className="px-4 py-2 text-right font-medium">Thought</th>
                          <th className="px-4 py-2 text-right font-medium">Cache Read</th>
                          <th className="px-4 py-2 text-right font-medium">Cache Write</th>
                          <th className="px-4 py-2 text-right font-medium">Total</th>
                          <th className="px-4 py-2 text-right font-medium">Tools</th>
                          <th className="px-4 py-2 text-left font-medium">Outcome</th>
                        </tr>
                      </thead>
                      <tbody>
                        {inspectedRows.map((turn, index) => (
                          <TurnInspectorRow key={turn.id} turn={turn} index={index} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {sessionHistory.hasOlder && (
                  <div className="border-t p-3 text-center">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      disabled={sessionHistory.loadingOlder}
                      onClick={sessionHistory.loadOlder}
                    >
                      {sessionHistory.loadingOlder ? "Loading…" : "Load older turns"}
                    </Button>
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
