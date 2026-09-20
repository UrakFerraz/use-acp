import { ChevronRight, CircleCheck, CircleX, LoaderCircle, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { type TeammateState, textTail } from "@/lib/teammates";
import { formatDuration } from "@/lib/usage";
import { cn } from "@/lib/utils";

function StatusBadge({ status }: { status: TeammateState["status"] }) {
  if (status === "completed") {
    return (
      <Badge variant="success">
        <CircleCheck aria-hidden="true" />
        done
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge variant="destructive">
        <CircleX aria-hidden="true" />
        failed
      </Badge>
    );
  }
  return (
    <Badge variant="warning">
      <LoaderCircle className="animate-spin" aria-hidden="true" />
      working
    </Badge>
  );
}

function TeammateCard({ teammate }: { teammate: TeammateState }) {
  const tail = textTail(teammate.text);
  const full = teammate.text.trim() || teammate.finalText?.trim() || "";
  const lastTool = teammate.tools.at(-1);
  const duration = formatDuration(teammate.durationMs);

  return (
    <Card className="gap-2 border-border/60 bg-muted/20 px-3 py-2.5 shadow-none">
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{teammate.name}</span>
        {duration && (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{duration}</span>
        )}
        <StatusBadge status={teammate.status} />
      </div>

      {teammate.status === "working" && lastTool && (
        <p className="truncate font-mono text-xs text-muted-foreground" title={lastTool}>
          {lastTool}
        </p>
      )}

      {tail ? (
        <pre className="max-h-28 overflow-hidden whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
          {tail}
        </pre>
      ) : (
        teammate.status === "working" && (
          <p className="text-xs text-muted-foreground">Working on its task…</p>
        )
      )}

      {(full || teammate.tools.length > 0) && (
        <Collapsible>
          <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronRight
              className="size-3.5 transition-transform group-data-[state=open]:rotate-90"
              aria-hidden="true"
            />
            Full output
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-2 space-y-2">
            {teammate.task && (
              <p className="text-xs text-muted-foreground">
                <span className="font-medium">Task:</span> {teammate.task}
              </p>
            )}
            {full && (
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded bg-background/60 p-2 text-xs leading-relaxed">
                {full}
              </pre>
            )}
            {teammate.tools.length > 0 && (
              <div className="space-y-0.5">
                <p className="text-xs font-medium">What it ran ({teammate.tools.length})</p>
                {teammate.tools.map((tool, index) => (
                  <p
                    // biome-ignore lint/suspicious/noArrayIndexKey: a teammate can run the same tool twice
                    key={`${tool}-${index}`}
                    className="truncate font-mono text-xs text-muted-foreground"
                    title={tool}
                  >
                    {tool}
                  </p>
                ))}
              </div>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
    </Card>
  );
}

/**
 * The team's members at work, kept apart from the supervisor's conversation. Renders nothing
 * for an agent that has no teammates, so a plain session looks unchanged.
 */
export function TeammatesPanel({
  teammates,
  className,
}: {
  teammates: TeammateState[];
  className?: string;
}) {
  if (teammates.length === 0) return null;
  const working = teammates.filter((t) => t.status === "working").length;

  return (
    <aside className={cn("flex min-h-0 flex-col bg-sidebar/40", className)}>
      <div className="flex items-center gap-2 border-b px-3 py-2.5">
        <Users className="size-4 text-muted-foreground" aria-hidden="true" />
        <span className="text-sm font-medium">Teammates</span>
        <Badge variant="secondary" className="ml-auto">
          {working > 0 ? `${working} working` : `${teammates.length} done`}
        </Badge>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {teammates.map((teammate) => (
          <TeammateCard key={teammate.memberId} teammate={teammate} />
        ))}
      </div>
    </aside>
  );
}
