import { useMemo, useState } from "react";
import { FactoryPhaseDetail } from "@/components/factory-phase-detail";
import { FactoryPhaseSwimlane } from "@/components/factory-phase-swimlane";
import { Badge } from "@/components/ui/badge";
import {
  eventsByPhase,
  gatesByPhase,
  lanesFor,
  latestEnvelope,
  statusTone,
} from "@/lib/factory-view";
import type {
  FactoryEnvelope,
  FactoryEvent,
  FactoryGateResult,
  FactoryRunDetail as FactoryRunDetailType,
} from "../../backend/src/contract.ts";

const TONE_VARIANT = {
  success: "success",
  warning: "warning",
  danger: "destructive",
  neutral: "secondary",
} as const;

function StatChip({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-muted/30 px-2.5 py-1.5">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="truncate text-xs font-medium" title={value}>
        {value}
      </p>
    </div>
  );
}

export function FactoryRunDetail({
  detail,
  events,
  envelopes,
  gates,
  nowMs,
}: {
  detail: FactoryRunDetailType | null;
  events: FactoryEvent[];
  envelopes: FactoryEnvelope[];
  gates: FactoryGateResult[];
  nowMs: number;
}) {
  const [selectedPhaseId, setSelectedPhaseId] = useState<string | null>(null);

  const lanes = useMemo(() => (detail ? lanesFor(detail) : []), [detail]);
  const eventsMap = useMemo(() => eventsByPhase(events), [events]);
  const gatesMap = useMemo(() => gatesByPhase(gates), [gates]);

  if (!detail) {
    return (
      <p className="p-6 text-center text-sm text-muted-foreground">
        Select a run on the left to see its detail.
      </p>
    );
  }

  const selectedPhase = detail.phases.find((p) => p.id === selectedPhaseId) ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={TONE_VARIANT[statusTone(detail.status)]}>{detail.status}</Badge>
        {detail.reason && (
          <span className="truncate text-xs text-muted-foreground" title={detail.reason}>
            {detail.reason}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatChip label="Baseline" value={(detail.attributes.baseSha as string) ?? "—"} />
        <StatChip
          label="Tokens"
          value={String(detail.attributes.totalTokens ?? detail.attributes.tokens ?? "—")}
        />
        <StatChip label="Duration" value={formatSpan(detail.startedAt, detail.endedAt, nowMs)} />
        <StatChip label="Workspace" value={detail.workspace ?? "—"} />
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-md border p-2">
        <FactoryPhaseSwimlane
          lanes={lanes}
          phases={detail.phases}
          runStartIso={detail.startedAt}
          nowMs={nowMs}
          selectedPhaseId={selectedPhaseId}
          onSelectPhase={setSelectedPhaseId}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
        <FactoryPhaseDetail
          phase={selectedPhase}
          envelope={selectedPhase ? latestEnvelope(envelopes, selectedPhase.id) : undefined}
          gates={selectedPhase ? (gatesMap.get(selectedPhase.id) ?? []) : []}
          events={selectedPhase ? (eventsMap.get(selectedPhase.id) ?? []) : []}
        />
      </div>
    </div>
  );
}

function formatSpan(startedAt: string, endedAt: string | null, nowMs: number): string {
  const start = Date.parse(startedAt);
  const end = endedAt ? Date.parse(endedAt) : nowMs;
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}
