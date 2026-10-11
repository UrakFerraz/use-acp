import type { UsageUpdate } from "@agentclientprotocol/sdk";
import { BarChart3, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { aggregateTurnUsages, contextLevel, contextPercent, formatTokenCount } from "@/lib/usage";
import type { TurnTiming, TurnUsage } from "../../src/state/types.js";
import type { SessionWindows } from "../hooks/use-session-windows.js";
import { SheetBody } from "./observability/sheet-body";

interface ObservabilitySheetProps {
  sessionUsage: UsageUpdate | null;
  turnUsages: TurnUsage[];
  turnTimings: TurnTiming[];
  agentName: string;
  sessionId: string | null;
  /** Whether this session has done anything, so an empty sheet can say which kind of empty */
  hasActivity: boolean;
  /** What the database knows of the session's windows; null until it answers */
  saved: SessionWindows | null;
  onOpenDashboard?: () => void;
}

/**
 * The chat header's usage button and the sheet it opens. The button shows the main window's
 * percentage (or the tab's token count for an agent with no window) and, for a session that spans
 * teammates or factory agents, how many more windows it has; everything inside is the compact
 * Context Explorer and the turns, in `SheetBody`.
 */
export function ObservabilitySheet({
  sessionUsage,
  turnUsages,
  turnTimings,
  agentName,
  sessionId,
  hasActivity,
  saved,
  onOpenDashboard,
}: ObservabilitySheetProps) {
  // The live reading is the freshest; a reloaded tab has none until the agent speaks again
  const percent = contextPercent(sessionUsage) ?? saved?.rootPercent ?? null;
  const tokens = aggregateTurnUsages(turnUsages).totalTokens;
  const more = saved && saved.windows > 1 ? saved.windows - 1 : 0;

  return (
    <Sheet>
      <Tooltip>
        <TooltipTrigger asChild>
          <SheetTrigger asChild>
            <Button variant="ghost" size="sm">
              <BarChart3 className="size-4" />
              {percent !== null && (
                <Badge
                  variant={contextLevel(percent) === "critical" ? "destructive" : "secondary"}
                  className="ml-1"
                >
                  {percent}%
                </Badge>
              )}
              {percent === null && tokens > 0 && (
                <Badge variant="secondary" className="ml-1">
                  {formatTokenCount(tokens)}
                </Badge>
              )}
              {more > 0 && (
                <Badge variant="outline" className="ml-1">
                  +{more} {more === 1 ? "window" : "windows"}
                </Badge>
              )}
            </Button>
          </SheetTrigger>
        </TooltipTrigger>
        <TooltipContent>Usage &amp; observability</TooltipContent>
      </Tooltip>
      <SheetContent side="right" className="flex w-full flex-col sm:max-w-xl">
        <SheetHeader className="flex flex-row items-start justify-between">
          <div>
            <SheetTitle>Usage &amp; Observability</SheetTitle>
            {sessionId && (
              <p className="text-xs text-muted-foreground">
                {agentName} · Session {sessionId.slice(0, 16)}…
              </p>
            )}
          </div>
          {onOpenDashboard && (
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenDashboard}
              className="mr-6 h-7 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="size-3.5" />
              <span>Full Page</span>
            </Button>
          )}
        </SheetHeader>

        <Separator />

        <ScrollArea className="min-h-0 flex-1 pr-4 [&_[data-slot=scroll-area-viewport]>div]:block!">
          {sessionId ? (
            <SheetBody
              sessionId={sessionId}
              agentName={agentName}
              sessionUsage={sessionUsage}
              turnUsages={turnUsages}
              turnTimings={turnTimings}
              hasActivity={hasActivity}
            />
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Start a session to see its usage.
            </p>
          )}
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
