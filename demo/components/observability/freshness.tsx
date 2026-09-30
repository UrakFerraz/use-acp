import { WifiOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatAgo } from "@/lib/usage";
import { useNow } from "../../hooks/use-now.js";
import type { HistoryStatus } from "../../hooks/use-observability-history.js";

/** When the numbers were last fetched, and a warning when they cannot be. */
export function Freshness({
  status,
  lastUpdatedAt,
}: {
  status: HistoryStatus;
  lastUpdatedAt: number | null;
}) {
  // Re-render each second so "3s ago" keeps counting without the data changing
  const now = useNow(true);
  const age = lastUpdatedAt === null ? null : formatAgo(now - lastUpdatedAt);

  if (status === "offline") {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="outline" className="gap-1 text-[10px] whitespace-nowrap text-warning">
            <WifiOff className="size-3" />
            Offline · this tab only
          </Badge>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">
          The observability backend cannot be reached, so this shows only what this tab has seen
          since it loaded.{age ? ` The database was last read ${age}.` : ""}
        </TooltipContent>
      </Tooltip>
    );
  }
  return (
    <span className="hidden text-[11px] whitespace-nowrap text-muted-foreground lg:inline">
      {status === "loading" || age === null ? "Loading…" : `Updated ${age}`}
    </span>
  );
}
