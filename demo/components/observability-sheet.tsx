import type { Cost, UsageUpdate } from "@agentclientprotocol/sdk";
import { BarChart3, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  type AggregatedUsage,
  aggregateTurnUsages,
  contextLevel,
  contextPercent,
  formatCost,
  formatDuration,
  formatTimestamp,
  formatTokenCount,
  usageReporting,
} from "@/lib/usage";
import { cn } from "@/lib/utils";
import { latencyStats } from "../../src/state/timing.js";
import type { TurnTiming, TurnUsage } from "../../src/state/types.js";

interface ObservabilitySheetProps {
  sessionUsage: UsageUpdate | null;
  turnUsages: TurnUsage[];
  turnTimings: TurnTiming[];
  agentName: string;
  sessionId: string | null;
  /** Whether this session has done anything, so an empty sheet can say which kind of empty */
  hasActivity: boolean;
  onOpenDashboard?: () => void;
}

const LEVEL_BAR: Record<ReturnType<typeof contextLevel>, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  critical: "bg-destructive",
};

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function ContextWindowCard({ usage }: { usage: UsageUpdate | null }) {
  if (!usage) return null;
  const percent = contextPercent(usage);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Context Window</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {percent === null ? (
          // agy reports token counts with no window at all; dividing by it used to print "Infinity%"
          <p className="text-sm text-muted-foreground">
            This agent reports no context window size.
          </p>
        ) : (
          <>
            <div className="flex items-end justify-between">
              <span className="text-2xl font-bold tabular-nums">{percent}%</span>
              <span className="text-xs text-muted-foreground">
                {formatTokenCount(usage.used)} / {formatTokenCount(usage.size)} tokens
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full transition-all",
                  LEVEL_BAR[contextLevel(percent)],
                )}
                style={{ width: `${Math.min(percent, 100)}%` }}
              />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function CostCard({ cost }: { cost: Cost | null | undefined }) {
  const formatted = formatCost(cost);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Session Cost</CardTitle>
      </CardHeader>
      <CardContent>
        {formatted === null ? (
          <p className="text-sm text-muted-foreground">Not reported by this agent.</p>
        ) : (
          <span className="text-2xl font-bold tabular-nums">{formatted}</span>
        )}
      </CardContent>
    </Card>
  );
}

function LatencyCard({ timings }: { timings: TurnTiming[] }) {
  const stats = latencyStats(timings);
  if (stats.turns === 0) return null;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Turn Latency</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-md border bg-muted/40 px-3 py-2">
            <p className="text-xs text-muted-foreground">Median</p>
            <p className="text-lg font-semibold tabular-nums">
              {formatDuration(stats.medianMs) ?? "—"}
            </p>
          </div>
          <div className="rounded-md border bg-muted/40 px-3 py-2">
            <p className="text-xs text-muted-foreground">First chunk</p>
            <p className="text-lg font-semibold tabular-nums">
              {formatDuration(stats.medianFirstChunkMs) ?? "—"}
            </p>
          </div>
          <div className="rounded-md border bg-muted/40 px-3 py-2">
            <p className="text-xs text-muted-foreground">Tool calls</p>
            <p className="text-lg font-semibold tabular-nums">{stats.toolCalls}</p>
          </div>
        </div>
        {stats.errors > 0 && (
          <p className="mt-2 text-xs text-destructive">
            {stats.errors} of {stats.turns} turns ended in an error
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function StatCell({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border bg-muted/40 px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{formatTokenCount(value)}</p>
    </div>
  );
}

function TokenTotalsCard({ totals }: { totals: AggregatedUsage }) {
  if (totals.totalTokens === 0) return null;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Session Totals</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-2">
          <StatCell label="Input" value={totals.inputTokens} />
          <StatCell label="Output" value={totals.outputTokens} />
          <StatCell label="Thought" value={totals.thoughtTokens} />
          <StatCell label="Cache Read" value={totals.cachedReadTokens} />
          <StatCell label="Cache Write" value={totals.cachedWriteTokens} />
          <StatCell label="Total" value={totals.totalTokens} />
        </div>
      </CardContent>
    </Card>
  );
}

function TurnBreakdownTable({ turns }: { turns: TurnUsage[] }) {
  if (turns.length === 0) return null;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Per-Turn Breakdown</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="px-3 py-2 text-left font-medium">Turn</th>
                <th className="px-3 py-2 text-right font-medium">Input</th>
                <th className="px-3 py-2 text-right font-medium">Output</th>
                <th className="px-3 py-2 text-right font-medium">Thought</th>
                <th className="px-3 py-2 text-right font-medium">Total</th>
                <th className="px-3 py-2 text-left font-medium">Stop</th>
              </tr>
            </thead>
            <tbody>
              {turns.map((turn, index) => (
                <TurnRow key={turn.id} index={index} turn={turn} />
              ))}
            </tbody>
            {turns.length > 1 && (
              <tfoot>
                <TotalsRow turns={turns} />
              </tfoot>
            )}
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function TurnRow({ index, turn }: { index: number; turn: TurnUsage }) {
  return (
    <tr className="border-b last:border-b-0 hover:bg-muted/50">
      <td className="px-3 py-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="cursor-default tabular-nums">{index + 1}</span>
          </TooltipTrigger>
          <TooltipContent>{formatTimestamp(turn.timestamp)}</TooltipContent>
        </Tooltip>
      </td>
      <td className="px-3 py-2 text-right tabular-nums">
        {formatTokenCount(turn.usage.inputTokens)}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">
        {formatTokenCount(turn.usage.outputTokens)}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">
        {formatTokenCount(turn.usage.thoughtTokens ?? 0)}
      </td>
      <td className="px-3 py-2 text-right font-medium tabular-nums">
        {formatTokenCount(turn.usage.totalTokens)}
      </td>
      <td className="px-3 py-2">
        {turn.stopReason && (
          <Badge variant="outline" className="text-[10px]">
            {turn.stopReason}
          </Badge>
        )}
      </td>
    </tr>
  );
}

function TotalsRow({ turns }: { turns: TurnUsage[] }) {
  const totals = aggregateTurnUsages(turns);
  return (
    <tr className="border-t bg-muted/30 font-medium">
      <td className="px-3 py-2">Σ</td>
      <td className="px-3 py-2 text-right tabular-nums">{formatTokenCount(totals.inputTokens)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{formatTokenCount(totals.outputTokens)}</td>
      <td className="px-3 py-2 text-right tabular-nums">
        {formatTokenCount(totals.thoughtTokens)}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{formatTokenCount(totals.totalTokens)}</td>
      <td className="px-3 py-2" />
    </tr>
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

/** Timing still applies, so this sits alongside the latency card rather than replacing it. */
function SilentAgentNote({ agentName }: { agentName: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Tokens &amp; Cost</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground">
          {agentName} does not report token usage. Reporting it is optional in ACP, so the timings
          above are measured by this client instead.
        </p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export function ObservabilitySheet({
  sessionUsage,
  turnUsages,
  turnTimings,
  agentName,
  sessionId,
  hasActivity,
  onOpenDashboard,
}: ObservabilitySheetProps) {
  const totals = aggregateTurnUsages(turnUsages);
  const percent = contextPercent(sessionUsage);
  const timedTurns = latencyStats(turnTimings).turns;
  const reporting = usageReporting(hasActivity, {
    contextPercent: percent,
    hasUsage: sessionUsage !== null || turnUsages.length > 0,
  });

  return (
    <Sheet>
      <Tooltip>
        <TooltipTrigger asChild>
          <SheetTrigger asChild>
            <Button variant="ghost" size="sm">
              <BarChart3 className="size-4" />
              {percent !== null && (
                <Badge
                  variant={contextLevel(percent) === "critical" ? "destructive" : "secondary"}
                  className="ml-1"
                >
                  {percent}%
                </Badge>
              )}
              {percent === null && totals.totalTokens > 0 && (
                <Badge variant="secondary" className="ml-1">
                  {formatTokenCount(totals.totalTokens)}
                </Badge>
              )}
            </Button>
          </SheetTrigger>
        </TooltipTrigger>
        <TooltipContent>Usage &amp; observability</TooltipContent>
      </Tooltip>
      <SheetContent side="right" className="flex w-full flex-col sm:max-w-lg">
        <SheetHeader className="flex flex-row items-start justify-between">
          <div>
            <SheetTitle>Usage &amp; Observability</SheetTitle>
            {sessionId && (
              <p className="text-xs text-muted-foreground">
                {agentName} · Session {sessionId.slice(0, 16)}…
              </p>
            )}
          </div>
          {onOpenDashboard && (
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenDashboard}
              className="mr-6 h-7 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="size-3.5" />
              <span>Full Page</span>
            </Button>
          )}
        </SheetHeader>

        <Separator />

        <ScrollArea className="flex-1 pr-4">
          {reporting !== "waiting" || timedTurns > 0 ? (
            <div className="space-y-4 pb-4">
              <LatencyCard timings={turnTimings} />
              {reporting === "silent" ? (
                <SilentAgentNote agentName={agentName} />
              ) : (
                <>
                  <ContextWindowCard usage={sessionUsage} />
                  <CostCard cost={sessionUsage?.cost} />
                  <TokenTotalsCard totals={totals} />
                  <TurnBreakdownTable turns={turnUsages} />
                </>
              )}
            </div>
          ) : (
            <EmptyState agentName={agentName} />
          )}
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
