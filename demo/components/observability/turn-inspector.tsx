import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { modelEffortLabel } from "@/lib/observability-dimensions";
import type { TurnRow } from "@/lib/observability-merge";
import {
  formatCost,
  formatCosts,
  formatDuration,
  formatTimestamp,
  formatTokenCount,
} from "@/lib/usage";
import { DataTable, EmptyRow, HeadRow, Td, Th } from "./table-parts";

const tokens = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : formatTokenCount(value);

function Outcome({ turn }: { turn: TurnRow }) {
  if (turn.error) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="destructive" className="text-[10px]">
            failed
          </Badge>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">{turn.error}</TooltipContent>
      </Tooltip>
    );
  }
  const label = turn.interrupted ? "interrupted" : turn.stopReason;
  return label ? (
    <Badge variant="outline" className="text-[10px]">
      {label}
    </Badge>
  ) : null;
}

/** What the database worked out about a saved turn: its cost, its model, where its time went. */
function Detail({ turn }: { turn: TurnRow }) {
  const detail = turn.detail;
  if (!detail) return null;
  const cost =
    detail.costState === "zero"
      ? "zero cost"
      : detail.costState === "paid"
        ? formatCosts(detail.costs)
        : null;
  const parts = [
    cost,
    detail.modelExact,
    detail.modelCalls
      ? `${detail.modelCalls} model ${detail.modelCalls === 1 ? "call" : "calls"}`
      : null,
    detail.permissionWaitMs ? `waited ${formatDuration(detail.permissionWaitMs)}` : null,
    detail.outputTokensPerSecond ? `${Math.round(detail.outputTokensPerSecond)} tok/s` : null,
    detail.partial ? "last call only" : null,
  ].filter((part): part is string => !!part);
  return parts.length > 0 ? (
    <span className="ml-1.5 text-[10px] text-muted-foreground">{parts.join(" · ")}</span>
  ) : null;
}

/** One turn, and beneath a team turn the members whose tokens it already contains. */
function TurnInspectorRow({
  turn,
  index,
  dense,
}: {
  turn: TurnRow;
  index: number;
  dense?: boolean;
}) {
  const usage = turn.usage;
  return (
    <>
      <tr className="border-b last:border-b-0 hover:bg-muted/40">
        <Td dense={dense} className="font-medium tabular-nums">
          {index + 1}
        </Td>
        <Td dense={dense} muted>
          {formatTimestamp(turn.timestamp)}
        </Td>
        <Td dense={dense} numeric>
          {formatDuration(turn.durationMs) ?? "—"}
        </Td>
        <Td dense={dense} numeric>
          {tokens(usage?.inputTokens)}
        </Td>
        <Td dense={dense} numeric>
          {tokens(usage?.outputTokens)}
        </Td>
        {!dense && <Td numeric>{usage ? formatTokenCount(usage.thoughtTokens ?? 0) : "—"}</Td>}
        <Td dense={dense} numeric>
          {usage ? formatTokenCount(usage.cachedReadTokens ?? 0) : "—"}
        </Td>
        {!dense && <Td numeric>{usage ? formatTokenCount(usage.cachedWriteTokens ?? 0) : "—"}</Td>}
        <Td dense={dense} numeric strong>
          {/* Only its last model call was reported: the turn used at least this much */}
          {turn.detail?.partial && usage ? "≥ " : ""}
          {tokens(usage?.totalTokens)}
        </Td>
        {!dense && <Td numeric>{turn.toolCalls || "—"}</Td>}
        <Td dense={dense}>
          <Outcome turn={turn} />
          {!dense && <Detail turn={turn} />}
        </Td>
      </tr>
      {turn.children.map((child) => (
        <tr key={child.id} className="border-b bg-muted/20 text-muted-foreground last:border-b-0">
          <Td dense={dense} />
          <Td dense={dense} colSpan={2}>
            <span className="flex flex-wrap items-center gap-1.5">
              ↳{" "}
              {child.contextLabel ??
                String(child.attributes.memberName ?? child.agentName ?? child.agentId)}
              {modelEffortLabel(child.model, child.effort) && (
                <span className="font-mono text-[10px]">
                  {modelEffortLabel(child.model, child.effort)}
                </span>
              )}
            </span>
          </Td>
          <Td dense={dense} numeric>
            {tokens(child.inputTokens)}
          </Td>
          <Td dense={dense} numeric>
            {tokens(child.outputTokens)}
          </Td>
          {!dense && <Td numeric>{tokens(child.thoughtTokens)}</Td>}
          <Td dense={dense} numeric>
            {tokens(child.cachedReadTokens)}
          </Td>
          {!dense && <Td numeric>{tokens(child.cachedWriteTokens)}</Td>}
          <Td dense={dense} numeric>
            {tokens(child.totalTokens)}
          </Td>
          {!dense && <Td />}
          <Td dense={dense} className="tabular-nums">
            {child.costDelta ? formatCost(child.costDelta) : ""}
          </Td>
        </tr>
      ))}
    </>
  );
}

/**
 * Every turn of a session with its tokens where the agent reported them; a team turn lists its
 * members beneath it (their tokens are inside the turn's, not extra), each with its own context,
 * model and what its window cost during the turn.
 */
export function TurnInspector({
  rows,
  dense,
  hasOlder,
  loadingOlder,
  onLoadOlder,
}: {
  rows: TurnRow[];
  dense?: boolean;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => void;
}) {
  const cols = dense ? 8 : 11;
  return (
    <div>
      <DataTable>
        <thead>
          <HeadRow>
            <Th dense={dense}>#</Th>
            <Th dense={dense}>Time</Th>
            <Th dense={dense} numeric>
              Duration
            </Th>
            <Th dense={dense} numeric>
              Input
            </Th>
            <Th dense={dense} numeric>
              Output
            </Th>
            {!dense && <Th numeric>Thought</Th>}
            <Th dense={dense} numeric>
              Cache read
            </Th>
            {!dense && <Th numeric>Cache write</Th>}
            <Th dense={dense} numeric>
              Total
            </Th>
            {!dense && <Th numeric>Tools</Th>}
            <Th dense={dense}>Outcome</Th>
          </HeadRow>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <EmptyRow colSpan={cols}>
              No turns recorded for this session yet. Each finished prompt appears here.
            </EmptyRow>
          ) : (
            rows.map((turn, index) => (
              <TurnInspectorRow key={turn.id} turn={turn} index={index} dense={dense} />
            ))
          )}
        </tbody>
      </DataTable>
      {hasOlder && onLoadOlder && (
        <div className="border-t p-3 text-center">
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            disabled={loadingOlder}
            onClick={onLoadOlder}
          >
            {loadingOlder ? "Loading…" : "Load older turns"}
          </Button>
        </div>
      )}
    </div>
  );
}
