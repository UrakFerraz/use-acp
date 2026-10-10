import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { GROUP_BY_LABELS, groupColor, groupLabel } from "@/lib/observability-dimensions";
import {
  costPerMillion,
  formatCost,
  formatCosts,
  formatDuration,
  formatTokenCount,
  soleCost,
} from "@/lib/usage";
import type { GroupBy, SummaryGroup } from "../../../backend/src/contract.ts";
import { DataTable, EmptyRow, HeadRow, Swatch, Td, Th } from "./table-parts";

/** A share of the total, as a thin bar in the neutral ink beside its percentage. */
function ShareBar({ share }: { share: number }) {
  const percent = Math.round(share * 100);
  return (
    <div className="flex items-center justify-end gap-2">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div
          className="h-full rounded-full bg-foreground/60"
          style={{ width: `${Math.min(100, share * 100)}%` }}
        />
      </div>
      <span className="w-8 text-right tabular-nums">{percent}%</span>
    </div>
  );
}

export function GroupBySelect({
  value,
  options,
  onChange,
}: {
  value: GroupBy;
  options: GroupBy[];
  onChange: (value: GroupBy) => void;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as GroupBy)}>
      <SelectTrigger className="h-7 w-auto gap-1.5 text-xs" aria-label="Group by">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            By {GROUP_BY_LABELS[option].toLowerCase()}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Spend grouped by one dimension, from the database. Tokens are counted where they were spent (a
 * team member's on its own model) and cost is what each group's contexts incurred, so the rows
 * add up to the total with nothing counted twice.
 */
export function BreakdownTable({
  groups,
  groupBy,
  dense,
}: {
  groups: SummaryGroup[];
  groupBy: GroupBy;
  dense?: boolean;
}) {
  const total = groups.reduce((sum, g) => sum + g.totalTokens, 0);
  const cols = 15;
  return (
    <DataTable>
      <thead>
        <HeadRow>
          <Th dense={dense}>{GROUP_BY_LABELS[groupBy]}</Th>
          <Th dense={dense} numeric>
            Turns
          </Th>
          <Th dense={dense} numeric>
            Input
          </Th>
          <Th dense={dense} numeric>
            Output
          </Th>
          <Th dense={dense} numeric>
            Cache read
          </Th>
          <Th dense={dense} numeric>
            Cache write
          </Th>
          <Th dense={dense} numeric>
            Total
          </Th>
          <Th dense={dense} numeric>
            Share
          </Th>
          <Th dense={dense} numeric>
            Cache hit
          </Th>
          <Th dense={dense} numeric>
            Cost
          </Th>
          <Th dense={dense} numeric>
            Cost / 1M
          </Th>
          <Th dense={dense} numeric>
            Zero-cost
          </Th>
          <Th dense={dense} numeric>
            Median
          </Th>
          <Th dense={dense} numeric>
            p95
          </Th>
          <Th dense={dense} numeric>
            Failed
          </Th>
        </HeadRow>
      </thead>
      <tbody>
        {groups.length === 0 ? (
          <EmptyRow colSpan={cols}>Nothing saved for these filters yet.</EmptyRow>
        ) : (
          groups.map((g) => {
            const reports = g.reportingTurns > 0;
            const color = groupColor(groupBy, g.key);
            return (
              <tr key={String(g.key)} className="border-b last:border-b-0 hover:bg-muted/40">
                <Td dense={dense} className="font-medium">
                  <span className="flex items-center gap-2">
                    {color && <Swatch color={color} />}
                    <span className="truncate">{groupLabel(groupBy, g.key, g.label)}</span>
                  </span>
                </Td>
                <Td dense={dense} numeric>
                  {g.turns}
                </Td>
                <Td dense={dense} numeric>
                  {reports ? formatTokenCount(g.inputTokens) : "—"}
                </Td>
                <Td dense={dense} numeric>
                  {reports ? formatTokenCount(g.outputTokens) : "—"}
                </Td>
                <Td dense={dense} numeric>
                  {reports ? formatTokenCount(g.cachedReadTokens) : "—"}
                </Td>
                <Td dense={dense} numeric>
                  {reports ? formatTokenCount(g.cachedWriteTokens) : "—"}
                </Td>
                <Td dense={dense} numeric strong>
                  {reports
                    ? `${(g.partialTurns ?? 0) > 0 ? "≥ " : ""}${formatTokenCount(g.totalTokens)}`
                    : "—"}
                </Td>
                <Td dense={dense} numeric>
                  {reports && total > 0 ? <ShareBar share={g.totalTokens / total} /> : "—"}
                </Td>
                <Td dense={dense} numeric>
                  {g.cacheHitRate === null ? "—" : `${Math.round(g.cacheHitRate * 100)}%`}
                </Td>
                <Td dense={dense} numeric>
                  {formatCosts(g.costsByCurrency) ?? "—"}
                </Td>
                <Td dense={dense} numeric>
                  {/* Over the tokens of paid turns: a free turn's rate is not zero */}
                  {formatCost(costPerMillion(soleCost(g.costsByCurrency), g.paidTokens)) ?? "—"}
                </Td>
                <Td dense={dense} numeric>
                  {(g.zeroCostTokens ?? 0) > 0 ? formatTokenCount(g.zeroCostTokens ?? 0) : "—"}
                </Td>
                <Td dense={dense} numeric>
                  {formatDuration(g.medianModelMs ?? g.medianMs) ?? "—"}
                </Td>
                <Td dense={dense} numeric>
                  {formatDuration(g.p95ModelMs ?? g.p95Ms) ?? "—"}
                </Td>
                <Td dense={dense} numeric>
                  {g.errors > 0 ? (
                    <Badge variant="destructive" className="text-[10px]">
                      {g.errors}
                    </Badge>
                  ) : (
                    "—"
                  )}
                </Td>
              </tr>
            );
          })
        )}
      </tbody>
    </DataTable>
  );
}
