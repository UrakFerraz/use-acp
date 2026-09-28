import { Archive, Loader2 } from "lucide-react";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { isStale, runTitle, statusTone } from "@/lib/factory-view";
import { cn } from "@/lib/utils";
import type { FactoryPhase, FactoryRunSummary } from "../../backend/src/contract.ts";

const TONE_VARIANT = {
  success: "success",
  warning: "warning",
  danger: "destructive",
  neutral: "secondary",
} as const;

function ToneBadge({
  tone,
  children,
}: {
  tone: ReturnType<typeof statusTone>;
  children: React.ReactNode;
}) {
  return <Badge variant={TONE_VARIANT[tone]}>{children}</Badge>;
}

function PhaseDots({ phases }: { phases: FactoryPhase[] }) {
  if (phases.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1" title="Phase status">
      {phases.map((phase) => (
        <span
          key={phase.id}
          title={`${phase.name}: ${phase.status}`}
          className={cn(
            "size-1.5 rounded-full",
            phase.status === "success" && "bg-success",
            phase.status === "failed" && "bg-destructive",
            phase.status === "running" && "animate-pulse bg-warning",
            phase.status === "pending" && "bg-muted-foreground/30",
            phase.status === "skipped" && "bg-muted-foreground/60",
          )}
        />
      ))}
    </div>
  );
}

function formatDuration(startedAt: string, endedAt: string | null, nowMs: number): string {
  const start = Date.parse(startedAt);
  const end = endedAt ? Date.parse(endedAt) : nowMs;
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

export function FactoryRunsList({
  runs,
  selectedAdwId,
  onSelect,
  onArchive,
  nowMs,
}: {
  runs: FactoryRunSummary[];
  selectedAdwId: string | null;
  onSelect: (adwId: string) => void;
  onArchive: (adwId: string, archived: boolean) => void;
  nowMs: number;
}) {
  if (runs.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-sm text-muted-foreground">No factory runs yet.</p>
    );
  }

  return (
    <div className="space-y-2 p-2">
      {runs.map((run) => {
        const tone = statusTone(run.status);
        const stale = isStale(run, nowMs);
        return (
          <Card
            key={run.adwId}
            className={cn(
              "cursor-pointer gap-2 p-3 transition-colors hover:border-primary/40",
              run.adwId === selectedAdwId && "border-primary",
            )}
            onClick={() => onSelect(run.adwId)}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{run.adw}</p>
                <p className="line-clamp-2 text-xs text-muted-foreground">{runTitle(run)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {run.status === "running" && <Loader2 className="size-3.5 animate-spin" />}
                <ToneBadge tone={tone}>{stale ? "stale" : run.status}</ToneBadge>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <PhaseDots phases={run.phases} />
              <div className="flex items-center gap-1">
                {run.agents.map((agent) => (
                  <span
                    key={agent.id}
                    title={`${agent.role} · ${agent.agentId}`}
                    className="size-2 rounded-full border border-background"
                    style={{ backgroundColor: laneColor(agent.role) }}
                  />
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{formatDuration(run.startedAt, run.endedAt, nowMs)}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={run.archived ? "Unarchive run" : "Archive run"}
                onClick={(event) => {
                  event.stopPropagation();
                  onArchive(run.adwId, !run.archived);
                }}
              >
                <Archive className={cn("size-3.5", run.archived && "text-primary")} />
              </Button>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

// Duplicated from factory-view.ts's private ROLE_COLORS (module-local there): kept here so this
// list card's per-role dots don't need the full lanesFor() computation just for a color.
const ROLE_COLORS: Record<string, string> = {
  planner: "#8b5cf6",
  builder: "#3b82f6",
  scout: "#10b981",
  reviewer: "#f59e0b",
  documenter: "#ec4899",
};

function laneColor(role: string): string {
  return ROLE_COLORS[role] ?? "#6b7280";
}
