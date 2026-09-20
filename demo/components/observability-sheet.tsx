import type { Cost, UsageUpdate } from "@agentclientprotocol/sdk";
import { BarChart3 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { TurnUsage } from "../../src/state/types.js";

interface ObservabilitySheetProps {
  sessionUsage: UsageUpdate | null;
  turnUsages: TurnUsage[];
  agentName: string;
  sessionId: string | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatTokenCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 10_000) return `${(count / 1_000).toFixed(1)}k`;
  return count.toLocaleString();
}

function formatCost(cost: Cost): string {
  return `${cost.currency === "USD" ? "$" : ""}${cost.amount.toFixed(4)} ${cost.currency}`;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

interface AggregatedUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
  totalTokens: number;
}

function aggregateTurnUsages(turns: TurnUsage[]): AggregatedUsage {
  return turns.reduce<AggregatedUsage>(
    (acc, t) => ({
      inputTokens: acc.inputTokens + t.usage.inputTokens,
      outputTokens: acc.outputTokens + t.usage.outputTokens,
      thoughtTokens: acc.thoughtTokens + (t.usage.thoughtTokens ?? 0),
      cachedReadTokens: acc.cachedReadTokens + (t.usage.cachedReadTokens ?? 0),
      cachedWriteTokens: acc.cachedWriteTokens + (t.usage.cachedWriteTokens ?? 0),
      totalTokens: acc.totalTokens + t.usage.totalTokens,
    }),
    {
      inputTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      totalTokens: 0,
    },
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function ContextWindowCard({ usage }: { usage: UsageUpdate | null }) {
  if (!usage) return null;

  const percent = Math.round((usage.used / usage.size) * 100);
  const colorClass = percent >= 80 ? "bg-destructive" : percent >= 60 ? "bg-warning" : "bg-success";

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Context Window</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="flex items-end justify-between">
          <span className="text-2xl font-bold tabular-nums">{percent}%</span>
          <span className="text-xs text-muted-foreground">
            {formatTokenCount(usage.used)} / {formatTokenCount(usage.size)} tokens
          </span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={cn("h-full rounded-full transition-all", colorClass)}
            style={{ width: `${Math.min(percent, 100)}%` }}
          />
        </div>
      </CardContent>
    </Card>
  );
}

function CostCard({ cost }: { cost: Cost }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Session Cost</CardTitle>
      </CardHeader>
      <CardContent>
        <span className="text-2xl font-bold tabular-nums">{formatCost(cost)}</span>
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
                <TurnRow key={turn.timestamp} index={index} turn={turn} />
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
          <TooltipContent>{formatTime(turn.timestamp)}</TooltipContent>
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

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export function ObservabilitySheet({
  sessionUsage,
  turnUsages,
  agentName,
  sessionId,
}: ObservabilitySheetProps) {
  const totals = aggregateTurnUsages(turnUsages);
  const contextPercent =
    sessionUsage && sessionUsage.size > 0
      ? Math.round((sessionUsage.used / sessionUsage.size) * 100)
      : null;

  const hasData = sessionUsage !== null || turnUsages.length > 0;

  return (
    <Sheet>
      <Tooltip>
        <TooltipTrigger asChild>
          <SheetTrigger asChild>
            <Button variant="ghost" size="sm">
              <BarChart3 className="size-4" />
              {contextPercent !== null && (
                <Badge
                  variant={contextPercent >= 80 ? "destructive" : "secondary"}
                  className="ml-1"
                >
                  {contextPercent}%
                </Badge>
              )}
              {contextPercent === null && totals.totalTokens > 0 && (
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
        <SheetHeader>
          <SheetTitle>Usage &amp; Observability</SheetTitle>
          {sessionId && (
            <p className="text-xs text-muted-foreground">
              {agentName} · Session {sessionId.slice(0, 16)}…
            </p>
          )}
        </SheetHeader>

        <Separator />

        <ScrollArea className="flex-1 pr-4">
          {hasData ? (
            <div className="space-y-4 pb-4">
              <ContextWindowCard usage={sessionUsage} />
              {sessionUsage?.cost && <CostCard cost={sessionUsage.cost} />}
              <TokenTotalsCard totals={totals} />
              <TurnBreakdownTable turns={turnUsages} />
            </div>
          ) : (
            <div className="flex h-40 flex-col items-center justify-center gap-2 text-muted-foreground">
              <BarChart3 className="size-8 opacity-40" />
              <p className="text-sm">No usage data available yet</p>
              <p className="text-xs">Send a prompt to start tracking token usage</p>
            </div>
          )}
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
