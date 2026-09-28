import { ArrowLeft, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { FactoryRunDetail } from "@/components/factory-run-detail";
import { FactoryRunsList } from "@/components/factory-runs-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useFactoryRun } from "@/hooks/use-factory-run";
import { useFactoryRuns } from "@/hooks/use-factory-runs";
import { getFactoryClient } from "@/lib/factory-api";

export interface SoftwareFactoryViewProps {
  activeSessionId: string | null;
  onBackToChat: () => void;
}

/** How often `nowMs` (used to grow a running phase's block and to flag a stale run) refreshes. */
const NOW_TICK_MS = 5000;

export function SoftwareFactoryView({ activeSessionId, onBackToChat }: SoftwareFactoryViewProps) {
  const [scope, setScope] = useState<"session" | "all">("session");
  const [selectedAdwId, setSelectedAdwId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const { status, runs, refresh } = useFactoryRuns({
    filters: scope === "session" && activeSessionId ? { acpSessionId: activeSessionId } : undefined,
  });
  const runView = useFactoryRun(selectedAdwId);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), NOW_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // The scope's filter is server-side (acpSessionId); switching back to "this chat" with no
  // active session shows nothing rather than silently falling back to "all".
  const visibleRuns = runs ?? [];

  const handleArchive = async (adwId: string, archived: boolean) => {
    await getFactoryClient().archive(adwId, archived);
    refresh();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onBackToChat}>
            <ArrowLeft />
            Back to chat
          </Button>
          <h2 className="text-sm font-semibold">Software Factory</h2>
          {status === "offline" && (
            <Badge variant="destructive" className="gap-1">
              <WifiOff className="size-3" />
              Offline
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-1 rounded-md border p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setScope("session")}
            className={`rounded px-2 py-1 ${scope === "session" ? "bg-secondary font-medium" : "text-muted-foreground"}`}
          >
            This chat's runs
          </button>
          <button
            type="button"
            onClick={() => setScope("all")}
            className={`rounded px-2 py-1 ${scope === "all" ? "bg-secondary font-medium" : "text-muted-foreground"}`}
          >
            All runs
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="w-80 shrink-0 overflow-auto border-r">
          {status === "loading" ? (
            <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>
          ) : (
            <FactoryRunsList
              runs={visibleRuns}
              selectedAdwId={selectedAdwId}
              onSelect={setSelectedAdwId}
              onArchive={handleArchive}
              nowMs={nowMs}
            />
          )}
        </div>
        <FactoryRunDetail
          detail={runView.detail}
          events={runView.events}
          envelopes={runView.envelopes}
          gates={runView.gates}
          nowMs={nowMs}
        />
      </div>
    </div>
  );
}
