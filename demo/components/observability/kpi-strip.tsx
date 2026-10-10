import { Coins, Database, Layers, Sparkles, Timer } from "lucide-react";
import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import {
  formatCost,
  formatCosts,
  formatDuration,
  formatTokenCount,
  type GlobalMetrics,
} from "@/lib/usage";
import { cn } from "@/lib/utils";

function Tile({
  label,
  icon,
  value,
  detail,
}: {
  label: string;
  icon: ReactNode;
  value: ReactNode;
  detail: ReactNode;
}) {
  return (
    <Card className="gap-0 py-0">
      <CardContent className="space-y-1 p-4">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          {label}
          {icon}
        </div>
        <div className="text-xl font-semibold tabular-nums sm:text-2xl">{value}</div>
        <div className="text-[11px] text-muted-foreground">{detail}</div>
      </CardContent>
    </Card>
  );
}

const iconClass = "size-4 text-muted-foreground";

/**
 * Five stat tiles over what the filters select: spend, cost, cache, context windows and latency.
 * Each is a number with its breakdown beneath, not a chart: a single figure reads fastest.
 */
export function KpiStrip({ metrics }: { metrics: GlobalMetrics }) {
  const currencies = Object.keys(metrics.costsByCurrency).length;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      <Tile
        label="Spend"
        icon={<Sparkles className={iconClass} />}
        // Some agents report only a turn's last model call: with those, this is a lower bound
        value={`${metrics.partialTurns > 0 ? "≥ " : ""}${formatTokenCount(metrics.totalTokens)}`}
        detail={
          <>
            In {formatTokenCount(metrics.inputTokens)} · Out{" "}
            {formatTokenCount(metrics.outputTokens)}
            {metrics.thoughtTokens > 0 && ` · Thought ${formatTokenCount(metrics.thoughtTokens)}`}
            {metrics.partialTurns > 0 &&
              ` · ${metrics.partialTurns} ${metrics.partialTurns === 1 ? "turn" : "turns"} counted by the last call only`}
          </>
        }
      />
      <Tile
        label="Cost"
        icon={<Coins className={iconClass} />}
        value={formatCost(metrics.totalCost) ?? (currencies > 1 ? "Mixed" : "—")}
        detail={
          <>
            {currencies > 1 ? formatCosts(metrics.costsByCurrency) : "What the agents reported"}
            {metrics.zeroCostTokens > 0 &&
              ` · ${formatTokenCount(metrics.zeroCostTokens)} tokens at zero cost`}
            {metrics.unreportedCostTokens > 0 &&
              ` · ${formatTokenCount(metrics.unreportedCostTokens)} with no cost reported`}
          </>
        }
      />
      <Tile
        label="Cache hit rate"
        icon={<Database className={iconClass} />}
        value={metrics.cacheHitRate === null ? "—" : `${metrics.cacheHitRate}%`}
        detail={
          <>
            Read {formatTokenCount(metrics.cachedReadTokens)} · Write{" "}
            {formatTokenCount(metrics.cachedWriteTokens)}
          </>
        }
      />
      <Tile
        label="Context windows"
        icon={<Layers className={iconClass} />}
        value={metrics.contextsTotal}
        detail={
          <span className={cn(metrics.contextsNearLimit > 0 && "font-medium text-destructive")}>
            {metrics.contextsNearLimit > 0
              ? `${metrics.contextsNearLimit} near the limit`
              : "None near the limit"}
          </span>
        }
      />
      <Tile
        label="Median turn"
        icon={<Timer className={iconClass} />}
        // The agent's own time where the database has it: a wait on the owner is not latency
        value={formatDuration(metrics.medianModelMs ?? metrics.medianLatencyMs) ?? "—"}
        detail={
          <>
            {metrics.medianModelMs !== null &&
              metrics.medianLatencyMs !== null &&
              metrics.medianModelMs !== metrics.medianLatencyMs &&
              `${formatDuration(metrics.medianLatencyMs)} with waits · `}
            {metrics.toolCalls} tool calls
            {metrics.errors > 0 && ` · ${metrics.errors} failed`}
          </>
        }
      />
    </div>
  );
}
