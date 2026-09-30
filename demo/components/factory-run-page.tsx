import { ArrowLeft, Loader2 } from "lucide-react";
import { useMemo } from "react";
import { StatChip, StatusChip } from "@/components/factory-chips";
import { FactoryPhaseDetail } from "@/components/factory-phase-detail";
import { FactoryWaterfall } from "@/components/factory-waterfall";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useFactoryRun } from "@/hooks/use-factory-run";
import { useNow } from "@/hooks/use-now";
import { fmtDate } from "@/lib/factory-format";
import {
  envelopesByPhase,
  eventsByPhase,
  gatesByPhase,
  isStale,
  runDurationMs,
} from "@/lib/factory-view";

export interface FactoryRunPageProps {
  adwId: string;
  phaseId: string | null;
  onSelectPhase: (phaseId: string | null) => void;
  onBack: () => void;
}

/** One run: what was asked, how it went, its waterfall, and the open stage below it. */
export function FactoryRunPage({ adwId, phaseId, onSelectPhase, onBack }: FactoryRunPageProps) {
  const view = useFactoryRun(adwId);
  const detail = view.detail;
  const nowMs = useNow(detail?.status === "running", 1000);

  const events = useMemo(() => eventsByPhase(view.events), [view.events]);
  const gates = useMemo(() => gatesByPhase(view.gates), [view.gates]);
  const envelopes = useMemo(() => envelopesByPhase(view.envelopes), [view.envelopes]);
  const phase = detail?.phases.find((p) => p.phaseId === phaseId) ?? null;

  if (view.status === "loading" && !detail) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading run {adwId}…
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="space-y-3 p-6">
        <p className="text-sm text-muted-foreground">
          {view.status === "offline" ? "The factory backend can't be reached." : `No run ${adwId}.`}
        </p>
        <Button variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft /> All runs
        </Button>
      </div>
    );
  }

  const stale = isStale(detail, Date.now());
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4">
      <div className="space-y-3">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={onBack}>
          <ArrowLeft /> All runs
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <p className="line-clamp-3 text-base font-medium">
              {detail.request ?? "(no request recorded)"}
            </p>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-muted-foreground">
              <span>{detail.adwId}</span>
              <span>·</span>
              <span>{detail.adwName ?? "adw"}</span>
              {detail.configId && (
                <>
                  <span>·</span>
                  <span>config {detail.configId}</span>
                </>
              )}
              {detail.engineer && (
                <>
                  <span>·</span>
                  <span>{detail.engineer}</span>
                </>
              )}
              <span>·</span>
              <span>{fmtDate(detail.startedAt)}</span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            {stale && <Badge variant="outline">stale</Badge>}
            <StatusChip status={detail.status} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <StatChip kind="runtime" value={runDurationMs(detail, nowMs)} />
          <StatChip kind="tokens" value={detail.totalTokens} />
          <StatChip kind="cost" value={detail.totalCost} />
          <StatChip kind="read" value={detail.usage.read} />
          <StatChip kind="written" value={detail.usage.written} />
        </div>
        {detail.error && detail.status !== "running" && (
          <p className="line-clamp-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 font-mono text-xs text-destructive">
            {detail.error}
          </p>
        )}
      </div>

      <FactoryWaterfall
        detail={detail}
        events={view.events}
        nowMs={nowMs}
        selectedPhaseId={phaseId}
        onSelectPhase={onSelectPhase}
      />

      {phase ? (
        <FactoryPhaseDetail
          adwId={detail.adwId}
          phase={phase}
          events={events.get(phase.phaseId) ?? []}
          envelopes={envelopes.get(phase.phaseId) ?? []}
          gates={gates.get(phase.phaseId) ?? []}
          nowMs={nowMs}
          onClose={() => onSelectPhase(null)}
        />
      ) : (
        <p className="text-center text-xs text-muted-foreground">
          Select a stage to see its agent, prompts, gates, cost and events.
        </p>
      )}
    </div>
  );
}
