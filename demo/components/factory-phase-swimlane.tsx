import { type FactoryLane, phaseBlocks, statusTone } from "@/lib/factory-view";
import { cn } from "@/lib/utils";
import type { FactoryPhase } from "../../backend/src/contract.ts";

const STATUS_BG = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  neutral: "bg-muted-foreground/40",
} as const;

/** Which lane a phase's block is drawn on. Engineer phases (commits) and code phases (tests) get
 * their own row; an agent phase goes on its owner role's row. */
function laneIdFor(phase: FactoryPhase, lanes: FactoryLane[]): string {
  if (phase.kind === "test") return "quality";
  if (phase.kind === "commit") return "git";
  const owner = lanes.find((lane) => lane.role && phase.attributes?.owner === lane.role);
  return owner?.id ?? "engineer";
}

export function FactoryPhaseSwimlane({
  lanes,
  phases,
  runStartIso,
  nowMs,
  selectedPhaseId,
  onSelectPhase,
}: {
  lanes: FactoryLane[];
  phases: FactoryPhase[];
  runStartIso: string;
  nowMs: number;
  selectedPhaseId: string | null;
  onSelectPhase: (phaseId: string) => void;
}) {
  const blocks = phaseBlocks(phases, runStartIso, nowMs);
  const byLane = new Map<string, typeof blocks>();
  for (const block of blocks) {
    const laneId = laneIdFor(block.phase, lanes);
    const list = byLane.get(laneId) ?? [];
    list.push(block);
    byLane.set(laneId, list);
  }

  return (
    <div className="space-y-1 overflow-x-auto">
      {lanes.map((lane) => (
        <div key={lane.id} className="flex min-w-[480px] items-center gap-2">
          <div className="flex w-24 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            {lane.color && (
              <span className="size-2 rounded-full" style={{ backgroundColor: lane.color }} />
            )}
            <span className="truncate">{lane.label}</span>
          </div>
          <div className="relative h-6 min-w-0 flex-1 rounded bg-muted/40">
            {(byLane.get(lane.id) ?? []).map(({ phase, offsetPct, widthPct }) => (
              <button
                key={phase.id}
                type="button"
                title={`${phase.name} · ${phase.status}`}
                onClick={() => onSelectPhase(phase.id)}
                className={cn(
                  "absolute top-0.5 h-5 rounded-sm transition-opacity hover:opacity-80",
                  STATUS_BG[statusTone(phase.status)],
                  phase.id === selectedPhaseId && "ring-2 ring-ring ring-offset-1",
                )}
                style={{ left: `${offsetPct}%`, width: `${widthPct}%` }}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
