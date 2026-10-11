import { ArrowLeft, BarChart3, Gauge } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import type { Session } from "@/lib/agents";
import { rangeStart } from "@/lib/observability-dimensions";
import { aggregateFromRollup, overlayPending, withKnownSessions } from "@/lib/observability-merge";
import { globalMetrics, sessionAggregates } from "@/lib/usage";
import type { GroupBy } from "../../../backend/src/contract.ts";
import { useAcpStore } from "../../../src/state/atoms.js";
import type { SessionId } from "../../../src/state/types.js";
import { useObservabilityHistory, usePendingRows } from "../../hooks/use-observability-history.js";
import { BreakdownTable, GroupBySelect } from "./breakdown-table";
import { ContextDialog } from "./context-dialog";
import { type DashboardFilters, FilterBar, type FilterOptions, NO_FILTERS } from "./filter-bar";
import { Freshness } from "./freshness";
import { KpiStrip } from "./kpi-strip";
import { SessionDetail } from "./session-detail";
import { SessionsTable } from "./sessions-table";
import { TokenDetail } from "./token-detail";

const BREAKDOWNS: GroupBy[] = ["agent", "model", "harness", "vendor", "effort"];

/**
 * The observability dashboard: filters, KPIs, spend by dimension, the root sessions, and the
 * selected session's context windows. Layout and state only; the numbers come from the database
 * (with this tab's undelivered rows laid on top), or from this tab alone while it is offline.
 */
export function ObservabilityPage({
  sessions,
  activeSessionId,
  onSelectSession,
  onBackToChat,
}: {
  sessions: Session[];
  activeSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onBackToChat: () => void;
}) {
  const sessionUsage = useAcpStore((s) => s.sessionUsage);
  const turnUsages = useAcpStore((s) => s.turnUsages);
  const turnTimings = useAcpStore((s) => s.turnTimings);
  const clearUsageData = useAcpStore((s) => s.clearUsageData);

  const [filters, setFilters] = useState<DashboardFilters>(NO_FILTERS);
  // Fixed when the range is chosen or refreshed, so the poll does not refetch on every render
  const [from, setFrom] = useState<string | undefined>(undefined);
  const [groupBy, setGroupBy] = useState<GroupBy>("model");
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    activeSessionId ?? sessions[0]?.id ?? null,
  );
  const [selectedContextId, setSelectedContextId] = useState<string | null>(null);
  // The context modal: on every window the filters select, or on one session's
  const [contextOf, setContextOf] = useState<{ sessionId: string | null } | null>(null);

  // Follow the chat: opening the dashboard after switching sessions shows that session
  useEffect(() => {
    if (activeSessionId) setSelectedSessionId(activeSessionId);
  }, [activeSessionId]);
  useEffect(() => setFrom(rangeStart(filters.range)), [filters.range]);

  const history = useObservabilityHistory({ ...filters, from, groupBy });
  const pending = usePendingRows();
  const online = history.status === "ok" && history.sessions !== null;

  const titleOf = useMemo(() => {
    const titles = new Map(sessions.map((s) => [s.id, s.title]));
    return (sessionId: string) => titles.get(sessionId);
  }, [sessions]);

  const sessionStats = useMemo(() => {
    const overlay = { agentId: filters.agentId, model: filters.model };
    if (!online || !history.sessions) {
      const live = sessionAggregates(sessions, sessionUsage, turnUsages, turnTimings);
      return filters.agentId ? live.filter((s) => s.agentId === filters.agentId) : live;
    }
    const saved = history.sessions.map((rollup) => aggregateFromRollup(rollup, titleOf));
    // Dimension filters the tab cannot answer (harness, vendor, effort, time) leave its own rows out
    const narrowed = filters.harness || filters.vendor || filters.effort || from;
    if (narrowed) return saved;
    return withKnownSessions(overlayPending(saved, pending, overlay, titleOf), sessions, overlay);
  }, [
    online,
    history.sessions,
    sessions,
    sessionUsage,
    turnUsages,
    turnTimings,
    pending,
    filters,
    from,
    titleOf,
  ]);

  const metrics = useMemo(
    () => globalMetrics(sessionStats, undefined, online ? history.totals : null),
    [sessionStats, online, history.totals],
  );
  const selected = sessionStats.find((s) => s.sessionId === selectedSessionId) ?? null;

  const options = useMemo((): FilterOptions => {
    if (online && history.options) {
      return {
        agents: history.options.agents.map((a) => ({ id: a.id, name: a.name ?? a.id })),
        // A backend older than the client leaves the newer lists out
        harnesses: history.options.harnesses ?? [],
        vendors: history.options.vendors ?? [],
        models: history.options.models ?? [],
        efforts: history.options.efforts ?? [],
      };
    }
    const agents = new Map<string, string>();
    for (const s of sessions) if (s.agentId) agents.set(s.agentId, s.agentName || s.agentId);
    const list = [...agents].map(([id, name]) => ({ id, name }));
    return { agents: list, harnesses: [], vendors: [], models: [], efforts: [] };
  }, [online, history.options, sessions]);

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b bg-background/95 px-4 backdrop-blur sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBackToChat}
            className="-ml-2 gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
            <span>Chat</span>
          </Button>
          <Separator orientation="vertical" className="h-4" />
          <BarChart3 className="size-5 text-primary" />
          <h1 className="truncate text-sm font-semibold tracking-tight sm:text-base">
            Observability
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5"
            onClick={() => setContextOf({ sessionId: null })}
          >
            <Gauge className="size-4" />
            <span className="hidden sm:inline">Context</span>
          </Button>
          <Freshness status={history.status} lastUpdatedAt={history.lastUpdatedAt} />
        </div>
      </header>

      {contextOf && (
        <ContextDialog
          // Opened anew each time, so it starts on the scope it was asked for
          key={contextOf.sessionId ?? "all"}
          open
          onOpenChange={(open) => !open && setContextOf(null)}
          live={null}
          session={
            contextOf.sessionId
              ? { sessionId: contextOf.sessionId, label: titleOf(contextOf.sessionId) }
              : null
          }
          initialScope={contextOf.sessionId ? "this" : "engine"}
          filters={{
            from,
            agentId: filters.agentId,
            model: filters.model,
            harness: filters.harness,
            vendor: filters.vendor,
            effort: filters.effort,
          }}
        />
      )}

      {/* Radix lays the viewport's content out as a table, which lets a wide table widen the whole
          page; as a block, each table scrolls inside its own card instead */}
      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
        <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
          <FilterBar
            filters={filters}
            options={options}
            online={online}
            onChange={setFilters}
            onRefresh={() => {
              setFrom(rangeStart(filters.range));
              history.refresh();
            }}
            onResetTelemetry={(sessionId) => clearUsageData(sessionId as SessionId | undefined)}
            inspectedSessionId={selectedSessionId}
            sessionCount={sessionStats.length}
          />

          <KpiStrip metrics={metrics} />

          <TokenDetail metrics={metrics} />

          {online && history.summary && (
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                <div>
                  <CardTitle className="text-sm font-semibold sm:text-base">
                    Where it went
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Tokens where they were spent (a teammate's on its own model) and cost incurred
                    in the range. Rows add up to the total.
                  </CardDescription>
                </div>
                <GroupBySelect value={groupBy} options={BREAKDOWNS} onChange={setGroupBy} />
              </CardHeader>
              <CardContent className="p-0">
                <BreakdownTable groups={history.summary.groups} groupBy={history.summary.groupBy} />
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="text-sm font-semibold sm:text-base">Sessions</CardTitle>
                <CardDescription className="text-xs">
                  Each conversation, with every context window it spans
                </CardDescription>
              </div>
              <Badge variant="secondary">{sessionStats.length}</Badge>
            </CardHeader>
            <CardContent className="p-0">
              <SessionsTable
                sessions={sessionStats}
                selectedSessionId={selectedSessionId}
                activeSessionId={activeSessionId}
                onSelect={(id) => {
                  setSelectedSessionId(id);
                  setSelectedContextId(null);
                }}
                onOpenChat={(id) => {
                  onSelectSession(id);
                  onBackToChat();
                }}
                onOpenContext={(id) => setContextOf({ sessionId: id })}
              />
            </CardContent>
          </Card>

          {selected && (
            <SessionDetail
              key={selected.sessionId}
              session={selected}
              online={online}
              selectedContextId={selectedContextId}
              onSelectContext={setSelectedContextId}
            />
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
