import type { ContentBlock, SessionConfigOption, ToolCallUpdate } from "@agentclientprotocol/sdk";
import {
  ArrowDown,
  Brain,
  ChevronRight,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Info,
  ListTodo,
  LoaderCircle,
  MessagesSquare,
  PlugZap,
  SlidersHorizontal,
  Unplug,
} from "lucide-react";
import type React from "react";
import { useEffect } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { useStickToBottom } from "@/hooks/use-stick-to-bottom";
import { cn } from "@/lib/utils";
import type { PlanNotification, SessionUpdate } from "../../src/client/types.js";
import type { NotificationEvent } from "../../src/state/types.js";
import { groupNotifications, mergeToolCalls } from "../../src/state/utils.js";
import { JsonRpcError } from "../../src/utils/jsonrpc-error.js";
import { logNever } from "../../src/utils/never.js";
import { CodeBlock } from "./code-block.js";
import { ContentBlockComponent } from "./content-block.js";
import { ToolCallCard } from "./tool-call.js";

type SessionNotificationEvent = Extract<NotificationEvent, { type: "session_notification" }>;

function formatTime(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString();
}

// Streaming sends a message as many chunks: join adjacent text chunks into one markdown block
function mergeTextBlocks(blocks: ContentBlock[]): ContentBlock[] {
  const merged: ContentBlock[] = [];
  for (const block of blocks) {
    const last = merged.at(-1);
    if (block.type === "text" && last?.type === "text") {
      merged[merged.length - 1] = { ...last, text: last.text + block.text };
    } else {
      merged.push(block);
    }
  }
  return merged;
}

function chunkContents(group: SessionNotificationEvent[]): ContentBlock[] {
  return mergeTextBlocks(
    group.flatMap((n) => {
      const update = n.data.update;
      return update.sessionUpdate === "user_message_chunk" ||
        update.sessionUpdate === "agent_message_chunk" ||
        update.sessionUpdate === "agent_thought_chunk"
        ? [update.content]
        : [];
    }),
  );
}

function ContentList({ blocks, className }: { blocks: ContentBlock[]; className?: string }) {
  return (
    <div className="space-y-2">
      {blocks.map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: merged chunks have no stable id
        <ContentBlockComponent key={index} content={block} className={className} />
      ))}
    </div>
  );
}

// Layout wrappers

function Timestamp({ time, className }: { time: string; className?: string }) {
  return <div className={cn("mb-1 text-[11px] text-muted-foreground/70", className)}>{time}</div>;
}

function UserMessage({ time, children }: { time: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-end">
      <Timestamp time={time} className="px-1" />
      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-message-user px-4 py-2.5 text-message-user-foreground sm:max-w-[75%] [&_[data-streamdown=inline-code]]:bg-foreground/10">
        {children}
      </div>
    </div>
  );
}

function AgentMessage({ time, children }: { time: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <Timestamp time={time} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function SystemLine({
  icon: Icon,
  time,
  children,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  time: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-center justify-center gap-1.5 text-center text-xs text-muted-foreground/70",
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{children}</span>
      {time && <span className="shrink-0 opacity-60">· {time}</span>}
    </div>
  );
}

function JsonDetails({ summary, value }: { summary: string; value: unknown }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group mx-auto flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ChevronRight
          className="size-3.5 transition-transform group-data-[state=open]:rotate-90"
          aria-hidden="true"
        />
        {summary}
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">
        <CodeBlock>{JSON.stringify(value, null, 2)}</CodeBlock>
      </CollapsibleContent>
    </Collapsible>
  );
}

// Individual notification renderers

function ConnectionNotification({
  notification,
}: {
  notification: Extract<NotificationEvent, { type: "connection_change" }>;
}) {
  const { status, error } = notification.data;
  const time = formatTime(notification.timestamp);
  const icon =
    status === "connected"
      ? PlugZap
      : status === "connecting"
        ? LoaderCircle
        : status === "error"
          ? CircleAlert
          : Unplug;

  return (
    <div className="space-y-1">
      <SystemLine
        icon={icon}
        time={time}
        className={cn(
          status === "connected" && "text-success",
          status === "error" && "text-destructive",
        )}
      >
        Connection {status}
      </SystemLine>
      {error && <p className="text-center text-xs break-words text-destructive">{error}</p>}
    </div>
  );
}

function ErrorNotification({
  notification,
}: {
  notification: Extract<NotificationEvent, { type: "error" }>;
}) {
  const error = notification.data;
  return (
    <Alert variant="destructive" className="border-destructive/25 bg-destructive/5">
      <CircleAlert />
      <AlertTitle className="flex justify-between gap-2">
        <span>Error</span>
        <span className="font-normal opacity-70">{formatTime(notification.timestamp)}</span>
      </AlertTitle>
      <AlertDescription className="min-w-0 space-y-2">
        <p className="break-words">{error.message}</p>
        {error instanceof JsonRpcError && (
          <CodeBlock className="w-full">{JSON.stringify(error.toJSON(), null, 2)}</CodeBlock>
        )}
        {error.stack && (
          <Collapsible className="w-full">
            <CollapsibleTrigger className="group flex items-center gap-1 text-xs hover:underline">
              <ChevronRight
                className="size-3.5 transition-transform group-data-[state=open]:rotate-90"
                aria-hidden="true"
              />
              Stack trace
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-2">
              <CodeBlock>{error.stack}</CodeBlock>
            </CollapsibleContent>
          </Collapsible>
        )}
      </AlertDescription>
    </Alert>
  );
}

function ThoughtBlock({ blocks, time }: { blocks: ContentBlock[]; time: string }) {
  return (
    <Collapsible className="rounded-lg border border-dashed border-border/50 bg-muted/20 px-3 py-2">
      <CollapsibleTrigger className="group flex w-full items-center gap-1.5 text-xs text-muted-foreground/80 hover:text-foreground">
        <ChevronRight
          className="size-3.5 transition-transform group-data-[state=open]:rotate-90"
          aria-hidden="true"
        />
        <Brain className="size-3.5" aria-hidden="true" />
        <span>Thinking</span>
        <span className="ml-auto opacity-60">{time}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2 max-h-60 overflow-y-auto">
        <ContentList blocks={blocks} className="text-muted-foreground" />
      </CollapsibleContent>
    </Collapsible>
  );
}

function PlanCard({ plan, time }: { plan: PlanNotification; time: string }) {
  const done = plan.entries.filter((entry) => entry.status === "completed").length;
  return (
    <Card className="gap-3 border-border/60 bg-muted/20 px-4 py-3 shadow-none">
      <div className="flex items-center gap-2 text-sm font-medium">
        <ListTodo className="size-4 text-muted-foreground" aria-hidden="true" />
        Plan
        <Badge variant="secondary">
          {done}/{plan.entries.length}
        </Badge>
        <span className="ml-auto text-xs font-normal text-muted-foreground/70">{time}</span>
      </div>
      <ul className="space-y-1.5">
        {plan.entries.map((entry, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: plan entries have no stable id
          <li key={index} className="flex items-start gap-2 text-sm">
            {entry.status === "completed" ? (
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-label="completed" />
            ) : entry.status === "in_progress" ? (
              <LoaderCircle
                className="mt-0.5 size-4 shrink-0 animate-spin text-warning"
                aria-label="in progress"
              />
            ) : (
              <Circle
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-label="pending"
              />
            )}
            <span
              className={cn(
                "min-w-0 flex-1 break-words",
                entry.status === "completed" && "text-muted-foreground line-through",
              )}
            >
              {entry.content}
            </span>
            {entry.priority && <Badge variant="outline">{entry.priority}</Badge>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function describeConfigOption(option: SessionConfigOption): string {
  if (option.type === "boolean") return `${option.name} ${option.currentValue ? "on" : "off"}`;
  const values = option.options.flatMap((o) => ("group" in o ? o.options : [o]));
  const current = values.find((o) => o.value === option.currentValue);
  return `${option.name} → ${current?.name ?? option.currentValue}`;
}

function SessionUpdateLine({ update, time }: { update: SessionUpdate; time: string }) {
  switch (update.sessionUpdate) {
    case "available_commands_update":
      return (
        <SystemLine icon={Info} time={time}>
          Available commands: {update.availableCommands.map((c) => `/${c.name}`).join(" ")}
        </SystemLine>
      );
    case "current_mode_update":
      return (
        <SystemLine icon={Info} time={time}>
          Switched to mode: {update.currentModeId}
        </SystemLine>
      );
    case "session_info_update":
      return (
        <SystemLine icon={Info} time={time}>
          Session info updated{update.title ? `: ${update.title}` : ""}
        </SystemLine>
      );
    case "config_option_update":
      return (
        <SystemLine icon={SlidersHorizontal} time={time}>
          Settings: {update.configOptions.map(describeConfigOption).join(" · ")}
        </SystemLine>
      );
    // Newer protocol updates the demo has no dedicated view for yet
    case "plan_update":
    case "plan_removed":
    case "usage_update":
    case "compaction_update":
    case "compaction_summary_chunk":
      return <JsonDetails summary={update.sessionUpdate} value={update} />;
    // Rendered by the grouped views in TimelineNotification
    case "user_message_chunk":
    case "agent_message_chunk":
    case "agent_thought_chunk":
    case "tool_call":
    case "tool_call_update":
    case "plan":
      return null;
    default:
      logNever(update);
      return (
        <JsonDetails
          summary={`Unhandled session update: ${(update as SessionUpdate).sessionUpdate}`}
          value={update}
        />
      );
  }
}

// One group of same-type notifications (see groupNotifications)
export function TimelineNotification({ notification }: { notification: NotificationEvent[] }) {
  const first = notification[0];
  if (!first) return null;
  const time = formatTime(first.timestamp);

  switch (first.type) {
    case "connection_change":
    case "error":
      return (
        <div className="space-y-2">
          {notification.map((n) =>
            n.type === "connection_change" ? (
              <ConnectionNotification key={n.id} notification={n} />
            ) : n.type === "error" ? (
              <ErrorNotification key={n.id} notification={n} />
            ) : null,
          )}
        </div>
      );
    case "session_notification":
      break;
    default:
      return <JsonDetails summary="Unknown notification" value={first} />;
  }

  const group = notification.filter(
    (n): n is SessionNotificationEvent => n.type === "session_notification",
  );
  const kind = first.data.update.sessionUpdate;

  switch (kind) {
    case "user_message_chunk":
      return (
        <UserMessage time={time}>
          <ContentList blocks={chunkContents(group)} />
        </UserMessage>
      );
    case "agent_message_chunk":
      return (
        <AgentMessage time={time}>
          <ContentList blocks={chunkContents(group)} />
        </AgentMessage>
      );
    case "agent_thought_chunk":
      return <ThoughtBlock blocks={chunkContents(group)} time={time} />;
    case "tool_call":
    case "tool_call_update": {
      const toolCalls = mergeToolCalls(group.map((n) => n.data.update as ToolCallUpdate));
      return (
        <AgentMessage time={time}>
          <div className="space-y-2">
            {toolCalls.map((toolCall) => (
              <ToolCallCard key={toolCall.toolCallId} toolCall={toolCall} />
            ))}
          </div>
        </AgentMessage>
      );
    }
    case "plan": {
      // Each plan update replaces the previous one, so only the latest matters
      const latest = group.at(-1)?.data.update;
      return latest?.sessionUpdate === "plan" ? <PlanCard plan={latest} time={time} /> : null;
    }
    default:
      return (
        <div className="space-y-1">
          {group.map((n) => (
            <SessionUpdateLine key={n.id} update={n.data.update} time={formatTime(n.timestamp)} />
          ))}
        </div>
      );
  }
}

// Shown while the agent works on a prompt; the label follows its latest update
function agentActivity(notifications: NotificationEvent[]): string {
  const lastGroup = groupNotifications(notifications.slice(-50)).at(-1);
  const first = lastGroup?.[0];
  if (first?.type !== "session_notification") return "Working";
  const kind = first.data.update.sessionUpdate;
  if (kind === "agent_thought_chunk") return "Thinking";
  if (kind === "tool_call" || kind === "tool_call_update") {
    const running = mergeToolCalls(
      (lastGroup ?? []).flatMap((n) =>
        n.type === "session_notification" ? (n.data.update as ToolCallUpdate) : [],
      ),
    ).findLast((call) => call.status === "in_progress" || call.status === "pending");
    if (running) return `Running ${running.title || "tool"}`;
  }
  return "Working";
}

function AgentWorking({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2" role="status" aria-live="polite">
      <div className="flex h-7 items-center gap-1 rounded-full bg-muted/60 px-3">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className="size-1.5 rounded-full bg-muted-foreground/70 motion-safe:animate-typing-dot"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </div>
      <span className="min-w-0 truncate text-xs text-muted-foreground/80">{label}…</span>
    </div>
  );
}

// Timeline container component: owns the scroll area and keeps it pinned to the latest message
export function NotificationTimeline({
  notifications,
  maxItems = 20,
  emptyDescription = "Connect to start seeing activity",
  isAgentWorking = false,
  reopeningLabel = null,
  resetKey,
  scrollRequest = 0,
}: {
  notifications: NotificationEvent[];
  maxItems?: number;
  emptyDescription?: string;
  isAgentWorking?: boolean;
  // Replaces the timeline while a session is being reloaded
  reopeningLabel?: string | null;
  // Changing it (e.g. switching sessions) jumps to the latest message
  resetKey?: unknown;
  // Bump to force-scroll to the bottom (e.g. the user just sent a message)
  scrollRequest?: number;
}) {
  const { scrollRef, contentRef, atBottom, onScroll, scrollToBottom } = useStickToBottom(resetKey);
  const allGroups = groupNotifications(notifications);
  const hiddenCount = Math.max(0, allGroups.length - maxItems);
  const groupedNotifications = allGroups.slice(-maxItems);

  useEffect(() => {
    if (scrollRequest > 0) scrollToBottom();
  }, [scrollRequest, scrollToBottom]);

  let body: React.ReactNode;
  if (reopeningLabel) {
    body = (
      <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
        <Spinner className="size-5" />
        Reopening "{reopeningLabel}"… the agent is replaying the conversation.
      </div>
    );
  } else if (notifications.length === 0 && !isAgentWorking) {
    body = (
      <Empty className="min-h-[60dvh]">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MessagesSquare />
          </EmptyMedia>
          <EmptyTitle>No messages yet</EmptyTitle>
          <EmptyDescription>{emptyDescription}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  } else {
    body = (
      <div className="space-y-5">
        {hiddenCount > 0 && (
          <SystemLine icon={CircleHelp} time="">
            {hiddenCount} earlier messages hidden
          </SystemLine>
        )}
        {groupedNotifications.map((group) => (
          <TimelineNotification key={group.at(0)?.id} notification={group} />
        ))}
        {isAgentWorking && <AgentWorking label={agentActivity(notifications)} />}
      </div>
    );
  }

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="h-full overflow-y-auto overscroll-contain"
      >
        {/* min-h-full (not h-full) so the bottom padding always counts toward the scroll height */}
        <div
          ref={contentRef}
          className="mx-auto min-h-full w-full max-w-3xl px-3 pt-6 pb-10 sm:px-6"
        >
          {body}
        </div>
      </div>
      {!atBottom && (
        <Button
          size="sm"
          variant="secondary"
          className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border shadow-sm"
          onClick={() => scrollToBottom("smooth")}
        >
          <ArrowDown />
          Jump to latest
        </Button>
      )}
    </div>
  );
}
