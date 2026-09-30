import { ArrowLeft, Factory, WifiOff } from "lucide-react";
import { useState } from "react";
import { FactoryRunPage } from "@/components/factory-run-page";
import { FactoryRunsGrid } from "@/components/factory-runs-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useFactoryRuns } from "@/hooks/use-factory-runs";
import { useNow } from "@/hooks/use-now";
import { getFactoryClient } from "@/lib/factory-api";
import type { FactoryRoute } from "@/lib/factory-route";

export interface SoftwareFactoryViewProps {
  activeSessionId: string | null;
  route: FactoryRoute;
  onNavigate: (route: FactoryRoute) => void;
  onBackToChat: () => void;
}

/**
 * The Software Factory: every ADW run as a card, and one run as a waterfall of its stages. The
 * page is the URL hash (#/factory, #/factory/<adw>, #/factory/<adw>/<phase>), so a run is a link.
 */
export function SoftwareFactoryView({
  activeSessionId,
  route,
  onNavigate,
  onBackToChat,
}: SoftwareFactoryViewProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
        <Button variant="ghost" size="sm" onClick={onBackToChat}>
          <ArrowLeft />
          Chat
        </Button>
        <Factory className="size-4 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-semibold">Software Factory</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {route.page === "run" ? (
          <FactoryRunPage
            adwId={route.adwId}
            phaseId={route.phaseId}
            onSelectPhase={(phaseId) => onNavigate({ page: "run", adwId: route.adwId, phaseId })}
            onBack={() => onNavigate({ page: "runs" })}
          />
        ) : (
          <RunsPage
            activeSessionId={activeSessionId}
            onOpen={(adwId) => onNavigate({ page: "run", adwId, phaseId: null })}
          />
        )}
      </div>
    </div>
  );
}

function RunsPage({
  activeSessionId,
  onOpen,
}: {
  activeSessionId: string | null;
  onOpen: (adwId: string) => void;
}) {
  const [scope, setScope] = useState<"session" | "all">(activeSessionId ? "session" : "all");
  const [archived, setArchived] = useState<Set<string>>(new Set());
  // "This chat" without a chat shows nothing rather than silently widening to every run
  const noSession = scope === "session" && !activeSessionId;
  const { status, runs, refresh } = useFactoryRuns({
    filters: scope === "session" && activeSessionId ? { acpSessionId: activeSessionId } : undefined,
  });
  const live = (runs ?? []).some((run) => run.status === "running");
  const nowMs = useNow(live, 1000);
  const visible = noSession ? [] : (runs ?? []).filter((run) => !archived.has(run.adwId));

  // Optimistic: the card goes at once; a failed archive puts it back.
  const archive = (adwId: string) => {
    setArchived((prev) => new Set(prev).add(adwId));
    getFactoryClient()
      .archive(adwId, true)
      .then(refresh)
      .catch(() =>
        setArchived((prev) => {
          const next = new Set(prev);
          next.delete(adwId);
          return next;
        }),
      );
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium">{visible.length} runs</span>
          {status === "offline" && (
            <Badge variant="destructive" className="gap-1">
              <WifiOff className="size-3" />
              Offline
            </Badge>
          )}
        </div>
        <fieldset className="m-0 flex min-w-0 items-center gap-0.5 rounded-md border p-0.5 text-xs">
          <legend className="sr-only">Show</legend>
          {(
            [
              ["session", "This chat"],
              ["all", "All runs"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={scope === value}
              onClick={() => setScope(value)}
              className={`rounded px-2 py-1 ${scope === value ? "bg-secondary font-medium" : "text-muted-foreground hover:text-foreground"}`}
            >
              {label}
            </button>
          ))}
        </fieldset>
      </div>

      {status === "loading" ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Loading runs…</p>
      ) : visible.length === 0 ? (
        <div className="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
          {noSession
            ? "No chat is open. Switch to All runs, or start a run from the Software Factory agent."
            : "No runs yet. Pick the Software Factory agent, choose an ADW, and send it a request."}
        </div>
      ) : (
        <FactoryRunsGrid runs={visible} nowMs={nowMs} onOpen={onOpen} onArchive={archive} />
      )}
    </div>
  );
}
