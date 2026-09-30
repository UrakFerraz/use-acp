import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { CodeBlock } from "@/components/code-block";
import {
  EVENT_TONE,
  eventDuration,
  eventLabel,
  parseToolCall,
  payloadOk,
} from "@/lib/factory-events";
import { fmtClock, fmtDuration, fmtTokens } from "@/lib/factory-format";
import { cn } from "@/lib/utils";
import type { FactoryEvent } from "../../backend/src/contract.ts";

const TONE_CLASS = {
  success: "text-success",
  danger: "text-destructive",
  info: "text-info",
  muted: "text-muted-foreground",
} as const;

/** One phase's events, oldest first; a row opens to its full payload. */
export function FactoryEventList({ events }: { events: FactoryEvent[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (events.length === 0) {
    return <p className="px-1 py-3 text-xs text-muted-foreground">No events yet.</p>;
  }
  return (
    <ol className="divide-y divide-border/50 rounded-md border">
      {events.map((event) => {
        const expanded = open === event.eventId;
        const failed = event.type === "tool_call" && !payloadOk(event);
        const duration = event.type === "tool_call" ? eventDuration(event) : null;
        const tone = failed ? "danger" : EVENT_TONE[event.type];
        return (
          <li key={event.eventId}>
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setOpen(expanded ? null : event.eventId)}
              className="flex w-full min-w-0 items-center gap-2 px-2 py-1 text-left font-mono text-[11px] hover:bg-muted/50"
            >
              {expanded ? (
                <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
              )}
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {fmtClock(event.startedAt)}
              </span>
              <span className={cn("w-20 shrink-0 truncate", TONE_CLASS[tone])}>{event.type}</span>
              <span className="min-w-0 flex-1 truncate">{eventLabel(event)}</span>
              {duration !== null && (
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {fmtDuration(duration)}
                </span>
              )}
              {event.tokens ? (
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {fmtTokens(event.tokens)} tok
                </span>
              ) : null}
            </button>
            {expanded && (
              <div className="space-y-2 px-2 pb-2">
                {event.type === "tool_call" ? <ToolCallDetail event={event} /> : null}
                <CodeBlock>{JSON.stringify(event.payload, null, 2)}</CodeBlock>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function ToolCallDetail({ event }: { event: FactoryEvent }) {
  const call = parseToolCall(event);
  if (!call.result_snippet) return null;
  return (
    <CodeBlock
      title={call.ok === false ? "result (failed)" : "result"}
      tone={call.ok === false ? "removed" : "default"}
    >
      {call.result_snippet}
    </CodeBlock>
  );
}
