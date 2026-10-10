import type { UsageUpdate } from "@agentclientprotocol/sdk";
import { BarChart3 } from "lucide-react";
import { useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import {
  contextState,
  rootContextFromAggregate,
  sessionFigures,
} from "@/lib/observability-context";
import {
  contextLevel,
  formatCosts,
  formatDuration,
  formatTokenCount,
  sessionAggregates,
  sumUsages,
  usageReporting,
} from "@/lib/usage";
import { cn } from "@/lib/utils";
import { latencyStats } from "../../../src/state/timing.js";
import type { SessionId, TurnTiming, TurnUsage } from "../../../src/state/types.js";
import { useSessionContexts } from "../../hooks/use-session-contexts.js";
import { useSessionTurns } from "../../hooks/use-session-turns.js";
import { ContextExplorer } from "./context-explorer";
import { LEVEL_FILL } from "./context-gauge";
import { TokenSplit } from "./token-detail";
import { TurnInspector } from "./turn-inspector";

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-md border bg-muted/40 px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="truncate text-lg font-semibold tabular-nums">{children}</div>
    </div>
  );
}

function EmptyState({ agentName }: { agentName: string }) {
  return (
    <div className="flex h-40 flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
      <BarChart3 className="size-8 opacity-40" />
      <p className="text-sm">Nothing to measure yet</p>
      <p className="text-xs">Send a prompt to {agentName} to start tracking this session</p>
    </div>
  );
}

/**
 * What the usage sheet shows once open: four headline figures, the session's context windows as
 * compact lanes (a lane opens its timeline in place), and its turns. It reads the database joined
 * to this tab's live store, so a reloaded tab still shows the whole session; with the backend
 * unreachable it is this tab's own window and turns.
 */
export function SheetBody({
  sessionId,
  agentName,
  sessionUsage,
  turnUsages,
  turnTimings,
  hasActivity,
}: {
  sessionId: string;
  agentName: string;
  sessionUsage: UsageUpdate | null;
  turnUsages: TurnUsage[];
  turnTimings: TurnTiming[];
  hasActivity: boolean;
}) {
  const live = useMemo(
    () => ({ sessionUsage, turnUsages, turnTimings }),
    [sessionUsage, turnUsages, turnTimings],
  );
  const offlineRoot = useMemo(() => {
    const id = sessionId as SessionId;
    const [agg] = sessionAggregates(
      [],
      { [id]: sessionUsage },
      { [id]: turnUsages },
      { [id]: turnTimings },
    );
    return agg ? rootContextFromAggregate({ ...agg, agentName }) : null;
  }, [sessionId, agentName, sessionUsage, turnUsages, turnTimings]);

  const contexts = useSessionContexts(sessionId, { offlineRoot });
  const { rows, view, history } = useSessionTurns(sessionId, live);
  const [selectedContextId, setSelectedContextId] = useState<string | null>(null);

  const figures = useMemo(() => sessionFigures(contexts.contexts), [contexts.contexts]);
  const tokens = useMemo(() => sumUsages(contexts.contexts), [contexts.contexts]);
  const stats = latencyStats(view.turnTimings);
  const percent = figures.root ? contextState(figures.root).percent : null;
  const reporting = usageReporting(hasActivity, {
    contextPercent: percent,
    hasUsage: figures.totalTokens > 0 || sessionUsage !== null || view.turnUsages.length > 0,
  });

  if (reporting === "waiting" && stats.turns === 0) return <EmptyState agentName={agentName} />;

  const cost = formatCosts(figures.costsByCurrency);
  return (
    <div className="space-y-4 pb-4">
      <div className="grid grid-cols-2 gap-2">
        <Figure label="Context">
          {percent === null ? (
            "—"
          ) : (
            <span className="flex items-center gap-2">
              {percent}%
              <span
                aria-hidden
                className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
                title={`${percent}% of the main window`}
              >
                <span
                  className={cn("block h-full rounded-full", LEVEL_FILL[contextLevel(percent)])}
                  style={{ width: `${Math.min(100, percent)}%` }}
                />
              </span>
            </span>
          )}
        </Figure>
        <Figure label="Tokens">
          {reporting === "silent" ? "—" : formatTokenCount(figures.totalTokens)}
        </Figure>
        <Figure label="Cost">{cost ?? "—"}</Figure>
        <Figure label="Median turn">{formatDuration(stats.medianMs) ?? "—"}</Figure>
      </div>

      {figures.totalTokens > 0 && (
        <section aria-label="Tokens by type" className="space-y-1">
          <h3 className="px-1 text-xs font-semibold">Tokens by type</h3>
          <TokenSplit dense usage={tokens} />
        </section>
      )}

      {stats.errors > 0 && (
        <p className="text-xs text-destructive">
          {stats.errors} of {stats.turns} turns ended in an error
        </p>
      )}

      {reporting === "silent" && (
        <Card>
          <CardContent className="text-sm text-muted-foreground">
            {agentName} does not report token usage. Reporting it is optional in ACP, so the timings
            here are measured by this client instead.
          </CardContent>
        </Card>
      )}

      <section aria-label="Context windows" className="space-y-1">
        <h3 className="px-1 text-xs font-semibold">
          {figures.extraWindows > 0
            ? `Context windows · ${contexts.contexts.length}`
            : "Context window"}
        </h3>
        <ContextExplorer
          variant="compact"
          contexts={contexts.contexts}
          timelines={contexts.timelines}
          selectedContextId={selectedContextId}
          onSelectContext={setSelectedContextId}
          hasMore={contexts.hasMore}
          onLoadMore={contexts.loadMore}
        />
      </section>

      <section aria-label="Turns" className="space-y-1">
        <h3 className="px-1 text-xs font-semibold">Turns</h3>
        <div className="rounded-md border">
          <TurnInspector
            dense
            rows={rows}
            hasOlder={history.hasOlder}
            loadingOlder={history.loadingOlder}
            onLoadOlder={history.loadOlder}
          />
        </div>
      </section>
    </div>
  );
}
