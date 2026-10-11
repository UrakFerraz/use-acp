import { Gauge, MessageSquare } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { harnessStyle, modelEffortLabel } from "@/lib/observability-dimensions";
import {
  contextLevel,
  formatCost,
  formatDuration,
  formatTokenCount,
  type SessionAggregates,
} from "@/lib/usage";
import { cn } from "@/lib/utils";
import { LEVEL_FILL } from "./context-gauge";
import { DataTable, EmptyRow, HeadRow, Swatch, Td, Th } from "./table-parts";

/** The session's fullest window as a small meter, or a dash when no window was reported. */
function PeakGauge({ percent: exact }: { percent: number | null }) {
  if (exact === null) return <span className="text-muted-foreground">—</span>;
  const percent = Math.round(exact);
  return (
    <div className="flex items-center justify-end gap-2" title={`Fullest window: ${percent}%`}>
      <div className="h-1.5 w-12 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div
          className={cn("h-full rounded-full", LEVEL_FILL[contextLevel(percent)])}
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </div>
      <span className="w-8 text-right tabular-nums">{percent}%</span>
    </div>
  );
}

/**
 * The root sessions the filters select, one row each; a session that spawned teammates or factory
 * agents says how many windows it spans. Clicking a row opens it in the detail below.
 */
export function SessionsTable({
  sessions,
  selectedSessionId,
  activeSessionId,
  onSelect,
  onOpenChat,
  onOpenContext,
}: {
  sessions: SessionAggregates[];
  selectedSessionId: string | null;
  activeSessionId: string | null;
  onSelect: (sessionId: string) => void;
  onOpenChat: (sessionId: string) => void;
  onOpenContext: (sessionId: string) => void;
}) {
  const cols = 13;
  return (
    <DataTable>
      <thead>
        <HeadRow>
          <Th>Session</Th>
          <Th>Agent</Th>
          <Th>Model</Th>
          <Th numeric>Windows</Th>
          <Th numeric>Peak context</Th>
          <Th numeric>Input</Th>
          <Th numeric>Output</Th>
          <Th numeric>Cache read</Th>
          <Th numeric>Cache write</Th>
          <Th numeric>Total</Th>
          <Th numeric>Cost</Th>
          <Th numeric>Median turn</Th>
          <Th className="w-20">
            <span className="sr-only">Actions</span>
          </Th>
        </HeadRow>
      </thead>
      <tbody>
        {sessions.length === 0 ? (
          <EmptyRow colSpan={cols}>
            No sessions for these filters yet. Start a session and send a prompt to see it here.
          </EmptyRow>
        ) : (
          sessions.map((s) => {
            const selected = s.sessionId === selectedSessionId;
            // Only when it adds something: an Agents Teams session's agent already says "teams"
            const harness =
              s.harness && s.harness !== "direct" && s.harness !== s.agentId
                ? harnessStyle(s.harness)
                : null;
            const windows = s.contexts ?? 1;
            return (
              <tr
                key={s.sessionId}
                onClick={() => onSelect(s.sessionId)}
                aria-selected={selected}
                className={cn(
                  "cursor-pointer border-b transition-colors last:border-b-0 hover:bg-muted/50",
                  selected && "bg-muted/60",
                )}
              >
                <Td className="max-w-56">
                  <div className="flex items-center gap-2">
                    <span className={cn("truncate font-mono", selected && "font-medium")}>
                      {s.title || `${s.sessionId.slice(0, 14)}…`}
                    </span>
                    {s.sessionId === activeSessionId && (
                      <Badge variant="outline" className="text-[10px] text-primary">
                        active
                      </Badge>
                    )}
                  </div>
                </Td>
                <Td muted>
                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                    {s.agentName || s.agentId || "Agent"}
                    {harness && (
                      <Badge variant="secondary" className="gap-1 text-[10px]">
                        <Swatch color={harness.color} />
                        {harness.label}
                      </Badge>
                    )}
                  </div>
                </Td>
                <Td muted className="font-mono text-[11px]">
                  <span
                    className="block max-w-40 truncate"
                    title={modelEffortLabel(s.model, s.effort) ?? undefined}
                  >
                    {modelEffortLabel(s.model, s.effort) ?? "—"}
                  </span>
                </Td>
                <Td numeric>
                  {windows > 1 ? (
                    <Badge
                      variant="secondary"
                      className="text-[10px]"
                      title={`${windows} context windows`}
                    >
                      {windows}
                    </Badge>
                  ) : (
                    windows
                  )}
                </Td>
                <Td numeric>
                  <PeakGauge percent={s.peakContextPercent ?? s.contextPercent} />
                </Td>
                <Td numeric>{s.hasUsage ? formatTokenCount(s.inputTokens) : "—"}</Td>
                <Td numeric>{s.hasUsage ? formatTokenCount(s.outputTokens) : "—"}</Td>
                <Td numeric>{s.hasUsage ? formatTokenCount(s.cachedReadTokens) : "—"}</Td>
                <Td numeric>{s.hasUsage ? formatTokenCount(s.cachedWriteTokens) : "—"}</Td>
                <Td numeric strong>
                  {s.hasUsage ? formatTokenCount(s.totalTokens) : "—"}
                </Td>
                <Td numeric>{formatCost(s.cost) ?? "—"}</Td>
                <Td numeric>
                  {formatDuration(s.latency.medianMs) ?? "—"}
                  {s.latency.errors > 0 && (
                    <Badge variant="destructive" className="ml-1.5 text-[10px]">
                      {s.latency.errors}
                    </Badge>
                  )}
                </Td>
                <Td className="text-right whitespace-nowrap">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label="Context window"
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpenContext(s.sessionId);
                        }}
                      >
                        <Gauge className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Context window</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label="Open chat"
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpenChat(s.sessionId);
                        }}
                      >
                        <MessageSquare className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Open chat</TooltipContent>
                  </Tooltip>
                </Td>
              </tr>
            );
          })
        )}
      </tbody>
    </DataTable>
  );
}
