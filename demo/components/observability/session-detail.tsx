import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getObservabilityClient } from "@/lib/observability-api";
import { rootContextFromAggregate } from "@/lib/observability-context";
import { childrenByTurn, mergeSessionView, turnRows } from "@/lib/observability-merge";
import type { SessionAggregates } from "@/lib/usage";
import type { GroupBy, SummaryResponse } from "../../../backend/src/contract.ts";
import { useAcpStore } from "../../../src/state/atoms.js";
import type { SessionId } from "../../../src/state/types.js";
import { useSessionContexts } from "../../hooks/use-session-contexts.js";
import { useSessionHistory } from "../../hooks/use-session-history.js";
import { BreakdownTable, GroupBySelect } from "./breakdown-table";
import { ContextExplorer } from "./context-explorer";
import { TurnInspector } from "./turn-inspector";

type Tab = "contexts" | "turns" | "spend";

const TABS: Array<{ value: Tab; label: string }> = [
  { value: "contexts", label: "Contexts" },
  { value: "turns", label: "Turns" },
  { value: "spend", label: "Spend" },
];

/** The session's spend by context, model or effort, from the database. */
function SpendTab({ sessionId, online }: { sessionId: string; online: boolean }) {
  const [groupBy, setGroupBy] = useState<GroupBy>("context");
  const [summary, setSummary] = useState<SummaryResponse | null>(null);

  useEffect(() => {
    if (!online) return;
    const abort = new AbortController();
    getObservabilityClient()
      .summary(groupBy, { sessionId }, abort.signal)
      .then(setSummary, () => setSummary(null));
    return () => abort.abort();
  }, [sessionId, groupBy, online]);

  if (!online) {
    return (
      <p className="py-8 text-center text-xs text-muted-foreground">
        Spend by context needs the observability backend, which cannot be reached.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <GroupBySelect
        value={groupBy}
        options={["context", "model", "effort", "vendor"]}
        onChange={setGroupBy}
      />
      {summary && summary.groupBy === groupBy ? (
        <BreakdownTable groups={summary.groups} groupBy={groupBy} />
      ) : (
        <p className="py-6 text-center text-xs text-muted-foreground">Loading…</p>
      )}
    </div>
  );
}

/** One session in depth: its context windows, its turns, and where its spend went. */
export function SessionDetail({
  session,
  online,
  selectedContextId,
  onSelectContext,
}: {
  session: SessionAggregates;
  online: boolean;
  selectedContextId: string | null;
  onSelectContext: (contextId: string | null) => void;
}) {
  const [tab, setTab] = useState<Tab>("contexts");
  const id = session.sessionId as SessionId;
  const sessionUsage = useAcpStore((s) => s.sessionUsage[id] ?? null);
  const turnUsages = useAcpStore((s) => s.turnUsages[id]);
  const turnTimings = useAcpStore((s) => s.turnTimings[id]);

  const offlineRoot = useMemo(() => rootContextFromAggregate(session), [session]);
  const contexts = useSessionContexts(session.sessionId, { offlineRoot });
  const history = useSessionHistory(session.sessionId);

  const rows = useMemo(() => {
    const view = mergeSessionView(history.history, {
      sessionUsage,
      turnUsages: turnUsages ?? [],
      turnTimings: turnTimings ?? [],
    });
    return turnRows(
      view.turnUsages,
      view.turnTimings,
      childrenByTurn(history.history?.turns ?? []),
    );
  }, [history.history, sessionUsage, turnUsages, turnTimings]);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <CardTitle className="min-w-0 truncate text-sm font-semibold sm:text-base">
          {session.title || `${session.sessionId.slice(0, 16)}…`}
        </CardTitle>
        <div role="tablist" aria-label="Session detail" className="flex gap-1">
          {TABS.map((t) => (
            <Button
              key={t.value}
              role="tab"
              aria-selected={tab === t.value}
              variant={tab === t.value ? "secondary" : "ghost"}
              size="sm"
              className="h-7 gap-1.5 text-xs"
              onClick={() => setTab(t.value)}
            >
              {t.label}
              {t.value === "contexts" && contexts.contexts.length > 1 && (
                <Badge variant="outline" className="h-4 px-1 text-[10px]">
                  {contexts.contexts.length}
                </Badge>
              )}
              {t.value === "turns" && rows.length > 0 && (
                <Badge variant="outline" className="h-4 px-1 text-[10px]">
                  {rows.length}
                </Badge>
              )}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent role="tabpanel" className={tab === "turns" ? "p-0" : undefined}>
        {tab === "contexts" && (
          <ContextExplorer
            variant="full"
            contexts={contexts.contexts}
            timelines={contexts.timelines}
            selectedContextId={selectedContextId}
            onSelectContext={onSelectContext}
            hasMore={contexts.hasMore}
            onLoadMore={contexts.loadMore}
          />
        )}
        {tab === "turns" && (
          <TurnInspector
            rows={rows}
            hasOlder={history.hasOlder}
            loadingOlder={history.loadingOlder}
            onLoadOlder={history.loadOlder}
          />
        )}
        {tab === "spend" && <SpendTab sessionId={session.sessionId} online={online} />}
      </CardContent>
    </Card>
  );
}
