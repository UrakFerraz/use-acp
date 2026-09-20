import type { ToolCallContent, ToolCallUpdate } from "@agentclientprotocol/sdk";
import {
  ChevronRight,
  CircleCheck,
  CircleX,
  FileDiff,
  LoaderCircle,
  MapPin,
  Terminal,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { formatDuration, timingMeta } from "@/lib/usage";
import { cn } from "@/lib/utils";
import type { ToolCallDiff, ToolCallStart } from "../../src/client/types.js";
import { logNever } from "../../src/utils/never.js";
import { CodeBlock } from "./code-block.js";
import { ContentBlockComponent } from "./content-block.js";

type ToolCallStatus = ToolCallStart["status"] | null | undefined;

function StatusBadge({ status }: { status: ToolCallStatus }) {
  switch (status) {
    case "completed":
      return (
        <Badge variant="success">
          <CircleCheck aria-hidden="true" />
          completed
        </Badge>
      );
    case "failed":
      return (
        <Badge variant="destructive">
          <CircleX aria-hidden="true" />
          failed
        </Badge>
      );
    case "in_progress":
    case "pending":
      return (
        <Badge variant="warning">
          <LoaderCircle className="animate-spin" aria-hidden="true" />
          {status.replace("_", " ")}
        </Badge>
      );
    default:
      return null;
  }
}

export function DiffContent({ diff }: { diff: ToolCallDiff }) {
  const hasOldText = !!diff.oldText?.trim().length;
  const hasNewText = !!diff.newText?.trim().length;

  return (
    <div className="space-y-2">
      <div className="flex min-w-0 items-center gap-2 text-xs">
        <FileDiff className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate font-medium">{diff.path}</span>
        <Badge variant="outline">{diff.type}</Badge>
      </div>
      {hasOldText && (
        <CodeBlock tone="removed" title="- Removed">
          {diff.oldText}
        </CodeBlock>
      )}
      {hasNewText && (
        <CodeBlock tone="added" title="+ Added">
          {diff.newText}
        </CodeBlock>
      )}
    </div>
  );
}

function ToolCallContentView({ content }: { content: ToolCallContent }) {
  switch (content.type) {
    case "content":
      return <ContentBlockComponent content={content.content} />;
    case "diff":
      return <DiffContent diff={content} />;
    case "terminal":
      return (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Terminal className="size-3.5" aria-hidden="true" />
          <span className="font-mono">{content.terminalId}</span>
        </div>
      );
    default:
      logNever(content);
      return <CodeBlock title="Unknown content type">{JSON.stringify(content, null, 2)}</CodeBlock>;
  }
}

export function ToolCallCard({
  toolCall,
  defaultOpen = false,
  className,
}: {
  toolCall: Omit<ToolCallUpdate, "sessionUpdate">;
  defaultOpen?: boolean;
  className?: string;
}) {
  const locations = toolCall.locations ?? [];
  const content = toolCall.content ?? [];
  const duration = formatDuration(timingMeta(toolCall));

  return (
    <Card className={cn("gap-3 border-border/60 bg-muted/20 px-4 py-3 shadow-none", className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Wrench className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {toolCall.title || "Tool Call"}
        </span>
        {toolCall.kind && <Badge variant="secondary">{toolCall.kind}</Badge>}
        {duration && (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{duration}</span>
        )}
        <StatusBadge status={toolCall.status} />
      </div>

      <div className="truncate font-mono text-xs text-muted-foreground/70">
        {toolCall.toolCallId}
      </div>

      {locations.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <MapPin className="size-3.5 text-muted-foreground" aria-hidden="true" />
          {locations.map((location, index) => (
            <Badge
              // biome-ignore lint/suspicious/noArrayIndexKey: index only disambiguates duplicate location paths in demo data
              key={`${location.path}-${index}`}
              variant="outline"
              className="max-w-full font-mono"
            >
              <span className="truncate">
                {location.line ? `${location.path}:${location.line}` : location.path}
              </span>
            </Badge>
          ))}
        </div>
      )}

      {content.length > 0 && (
        <Collapsible defaultOpen={defaultOpen}>
          <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronRight
              className="size-3.5 transition-transform group-data-[state=open]:rotate-90"
              aria-hidden="true"
            />
            Content ({content.length})
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-2 space-y-3">
            {content.map((item, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: tool call content has no stable id
              <ToolCallContentView key={index} content={item} />
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </Card>
  );
}
