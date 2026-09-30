import { Archive } from "lucide-react";
import { useMemo } from "react";
import { StatChip, StatusChip } from "@/components/factory-chips";
import { Button } from "@/components/ui/button";
import { fmtDate } from "@/lib/factory-format";
import { ownerStyle } from "@/lib/factory-palette";
import { factoryHash } from "@/lib/factory-route";
import { adwIdOf, agentColors, isStale, runDurationMs, runTitle } from "@/lib/factory-view";
import { layoutWaterfall } from "@/lib/factory-waterfall";
import { cn } from "@/lib/utils";
import type { FactoryRunSummary } from "../../backend/src/contract.ts";
import { adwById, remainingPlanned } from "../software-factory-acp/adw-catalog.ts";

export interface FactoryRunsGridProps {
  runs: FactoryRunSummary[];
  nowMs: number;
  onOpen: (adwId: string) => void;
  onArchive: (adwId: string) => void;
}

/** Every run as a card, newest first, each with a miniature of its waterfall. */
export function FactoryRunsGrid({ runs, nowMs, onOpen, onArchive }: FactoryRunsGridProps) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3">
      {runs.map((run) => (
        <li key={run.adwId}>
          <RunCard run={run} nowMs={nowMs} onOpen={onOpen} onArchive={onArchive} />
        </li>
      ))}
    </ul>
  );
}

function RunCard({
  run,
  nowMs,
  onOpen,
  onArchive,
}: {
  run: FactoryRunSummary;
  nowMs: number;
  onOpen: (adwId: string) => void;
  onArchive: (adwId: string) => void;
}) {
  const stale = isStale(run, nowMs);
  return (
    <article
      className={cn(
        "group relative flex h-full flex-col gap-2 rounded-lg border bg-card p-3 transition-colors hover:border-foreground/30",
        run.status === "running" && "border-warning/50",
        run.status === "fail" && "border-destructive/40",
      )}
    >
      <a
        href={factoryHash({ page: "run", adwId: run.adwId, phaseId: null })}
        onClick={(event) => {
          event.preventDefault();
          onOpen(run.adwId);
        }}
        className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="sr-only">
          Open run {run.adwId}: {runTitle(run)}
        </span>
      </a>
      <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-muted-foreground">
        <span className="truncate">
          {run.adwId} · {run.adwName ?? "adw"}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          className="relative z-10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          aria-label={`Archive run ${run.adwId}`}
          onClick={() => onArchive(run.adwId)}
        >
          <Archive />
        </Button>
      </div>
      <p className="line-clamp-2 min-h-10 text-sm">{runTitle(run)}</p>
      <MiniWaterfall run={run} nowMs={nowMs} />
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusChip status={run.status} />
        {stale && <span className="text-[11px] text-muted-foreground">stale</span>}
        <StatChip kind="runtime" value={runDurationMs(run, nowMs)} compact />
        <StatChip kind="tokens" value={run.totalTokens} compact />
        <StatChip kind="cost" value={run.totalCost} compact />
        <span className="ml-auto text-[11px] text-muted-foreground">{fmtDate(run.startedAt)}</span>
      </div>
    </article>
  );
}

const MINI_ROWS = 16;

/**
 * The run's waterfall in miniature: the same layout, one hairline bar per stage, no labels.
 * Decorative (the card's text and status say what it shows), so it is hidden from readers.
 */
function MiniWaterfall({ run, nowMs }: { run: FactoryRunSummary; nowMs: number }) {
  const colors = useMemo(() => agentColors(run.agents), [run.agents]);
  const layout = useMemo(
    () =>
      layoutWaterfall({
        run,
        phases: run.phases,
        planned: adwById(adwIdOf(run.adwName) ?? "")?.plannedPhases ?? [],
        remaining: remainingPlanned,
        toolCalls: [],
        nowMs,
      }),
    [run, nowMs],
  );
  const rows = layout.rows.slice(0, MINI_ROWS);
  const hidden = layout.rows.length - rows.length;
  if (rows.length === 0) {
    return <div className="h-12 rounded-md bg-muted/40" aria-hidden />;
  }
  return (
    <div aria-hidden className="relative rounded-md bg-muted/30 px-1.5 py-1.5">
      <div className="relative space-y-[2px]">
        {layout.nowPct !== null && (
          <div
            className="absolute inset-y-0 w-px bg-primary/60"
            style={{ left: `${layout.nowPct}%` }}
          />
        )}
        {rows.map((row) => (
          <div key={row.key} className="relative h-[5px]">
            <div
              className={cn(
                "absolute inset-y-0 rounded-[2px]",
                row.ghost && "border border-dashed border-muted-foreground/50",
                row.status === "running" && "animate-pulse",
                row.status === "fail" && "factory-bar-fail",
              )}
              style={{
                left: `${row.leftPct}%`,
                width: `${Math.max(row.widthPct, 0.8)}%`,
                backgroundColor: row.ghost ? undefined : ownerStyle(row, colors).color,
              }}
            />
          </div>
        ))}
      </div>
      {hidden > 0 && (
        <div className="mt-1 text-[10px] text-muted-foreground">+{hidden} more stages</div>
      )}
    </div>
  );
}
