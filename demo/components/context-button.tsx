import { Gauge } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { contextLevel } from "@/lib/usage";
import type { ContextProbe } from "../hooks/use-claude-context.js";
import { ContextDialog, type LiveSession } from "./observability/context-dialog";

/**
 * The chat header's Context button and the modal it opens. The badge is how full the session's
 * own window is, the same reading as the usage button beside it.
 */
export function ContextButton({
  live,
  percent,
  probe,
}: {
  /** The session in the chat; null before one is started */
  live: LiveSession | null;
  percent: number | null;
  /** How to ask the session for its `/context` report; null for agents that have none */
  probe: ContextProbe | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="sm" disabled={!live} onClick={() => setOpen(true)}>
            <Gauge className="size-4" />
            <span className="hidden sm:inline">Context</span>
            {percent !== null && (
              <Badge
                variant={contextLevel(percent) === "critical" ? "destructive" : "secondary"}
                className="ml-1"
              >
                {percent}%
              </Badge>
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent>Context window in detail</TooltipContent>
      </Tooltip>
      <ContextDialog open={open} onOpenChange={setOpen} live={live} probe={probe} />
    </>
  );
}
