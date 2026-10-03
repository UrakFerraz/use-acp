import { Brain, ChevronDown, ChevronRight, Clock, PanelRightClose, Wrench } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { runtimeStatus } from "@/lib/newio/agent-types";
import { conversationTitle } from "@/lib/newio/conversation";
import { messageTime } from "@/lib/newio/format";
import type { PeekClient } from "@/lib/newio/peek-api";
import { useLoad } from "@/lib/newio/use-load";
import { cn } from "@/lib/utils";
import type { NewioActivity, NewioLiveSession } from "../../../../backend/src/newio/contract.ts";
import { pinnedConversation } from "../../../../backend/src/newio/routing.ts";
import { useNewio } from "../newio-context";

const SESSION_LABELS: Record<NewioLiveSession["kind"], string> = {
  shared: "Shared session",
  hub: "Hub session",
  spoke: "Work Session spoke",
  conversation: "Conversation session",
  contacts: "Contacts session",
  cron: "Cron session",
};

const STATUS_STYLES: Record<NewioLiveSession["status"], string> = {
  working: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
  waiting_permission: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  idle: "bg-muted text-muted-foreground",
  starting: "bg-muted text-muted-foreground",
  closed: "bg-muted text-muted-foreground",
};

const STATUS_LABELS: Record<NewioLiveSession["status"], string> = {
  working: "Working",
  waiting_permission: "Waiting on you",
  idle: "Idle",
  starting: "Starting",
  closed: "Closed",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b px-4 py-3">
      <h4 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h4>
      {children}
    </section>
  );
}

function countdown(expiresAt: unknown, now: number): string {
  if (typeof expiresAt !== "string") return "";
  const seconds = Math.max(0, Math.round((Date.parse(expiresAt) - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A long block (the prompt the agent got) that opens on demand */
function Fold({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <Chevron className="size-3.5" /> {label}
      </button>
      {open && (
        <pre className="mt-1 max-h-72 overflow-auto rounded-md bg-muted p-2 text-[11px] leading-snug whitespace-pre-wrap">
          {text}
        </pre>
      )}
    </div>
  );
}

/**
 * Activity as the agent sees it: is it online, what each of its sessions is doing, the turn in
 * flight (the prompt it got, its thoughts, tool calls, what it's waiting on), and the context
 * it carries (memory, handoff notes, scheduled jobs). All of it read-only.
 */
export function PeekActivityPanel({
  agentId,
  client,
  onOpenConversation,
  onCollapse,
}: {
  agentId: string;
  client: PeekClient;
  onOpenConversation: (id: string) => void;
  onCollapse: () => void;
}) {
  const live = useNewio((state) => state.agentLive[agentId]);
  const activity = useNewio((state) => state.activity);
  const conversations = useNewio((state) => state.conversations);
  const memoryRevision = useNewio((state) => state.revision.memory[agentId] ?? 0);
  const turns = useMemo(
    () => activity.filter((item) => item.type === "turn_end").length,
    [activity],
  );
  const { data: carried } = useLoad(async () => {
    const [memory, crons, sessions] = await Promise.all([
      client.memory(),
      client.crons(),
      client.sessions(),
    ]);
    return { memory, crons: crons.crons, stored: sessions.stored };
  }, [agentId, memoryRevision, turns]);
  const status = runtimeStatus(live?.status);
  const [now, setNow] = useState(() => Date.now());
  const feed = useRef<HTMLDivElement>(null);
  const pinnedToEnd = useRef(true);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the feed as it grows
  useEffect(() => {
    const el = feed.current;
    if (el && pinnedToEnd.current) el.scrollTop = el.scrollHeight;
  }, [activity]);

  // A tool call's latest status, and a permission request's latest state, by id
  const latest = useMemo(() => {
    const tools = new Map<string, string>();
    const permissions = new Map<string, NewioActivity>();
    for (const item of activity) {
      const toolId = item.meta?.tool_call_id;
      if (typeof toolId === "string" && typeof item.meta?.status === "string") {
        tools.set(toolId, item.meta.status);
      }
      const messageId = item.meta?.message_id;
      if (item.type === "permission" && typeof messageId === "string")
        permissions.set(messageId, item);
    }
    return { tools, permissions };
  }, [activity]);

  const titleOf = (id: string | null) => {
    const conversation = id ? conversations[id] : undefined;
    return conversation ? conversationTitle(conversation, agentId) : null;
  };

  const handoffs = carried?.stored.filter((session) => session.handoff_note) ?? [];

  return (
    <aside className="flex w-96 shrink-0 flex-col border-l bg-background">
      <header className="flex h-16 shrink-0 items-center justify-between border-b px-4">
        <div>
          <h3 className="font-semibold">Activity</h3>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className={cn("size-2 rounded-full", status.tone)} />
            {status.label}
            {live && ` · ${live.session_mode}`}
          </p>
        </div>
        <button
          type="button"
          aria-label="Hide activity"
          onClick={onCollapse}
          className="rounded-md p-1.5 text-muted-foreground hover:text-foreground"
        >
          <PanelRightClose className="size-5" />
        </button>
      </header>

      <div
        ref={feed}
        onScroll={(event) => {
          const el = event.currentTarget;
          pinnedToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <Section title="Sessions">
          {!live || live.sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {live ? "No session open yet." : "The agent isn't running."}
            </p>
          ) : (
            <ul className="space-y-2">
              {live.sessions.map((session) => {
                const conversationId =
                  session.conversation_id ?? pinnedConversation(session.route_key);
                const title = titleOf(conversationId);
                const percent =
                  session.context && session.context.size > 0
                    ? Math.round((session.context.used / session.context.size) * 100)
                    : null;
                return (
                  <li key={session.route_key} className="rounded-lg border p-2.5 text-sm">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {SESSION_LABELS[session.kind]}
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-medium",
                          STATUS_STYLES[session.status],
                        )}
                      >
                        {STATUS_LABELS[session.status]}
                      </span>
                    </div>
                    {title && conversationId && (
                      <button
                        type="button"
                        onClick={() => onOpenConversation(conversationId)}
                        className="mt-1 block max-w-full truncate text-left text-xs text-newio-accent hover:underline"
                      >
                        {session.status === "idle" || session.status === "closed" ? "For" : "In"}{" "}
                        {title}
                      </button>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                      {percent !== null && `Context ${percent}% · `}
                      {session.queued > 0 && `${session.queued} queued · `}
                      {session.model?.current && `${session.model.current} · `}
                      {session.mode?.current && `${session.mode.current} · `}
                      {messageTime(session.last_activity_at)}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section title="What it's doing">
          {activity.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet in this run.</p>
          ) : (
            <ul className="space-y-2">
              {activity.map((item) => (
                <ActivityRow
                  key={item.id}
                  item={item}
                  now={now}
                  toolStatus={latest.tools}
                  permissions={latest.permissions}
                  conversationTitle={titleOf(
                    typeof item.meta?.conversation_id === "string"
                      ? item.meta.conversation_id
                      : null,
                  )}
                />
              ))}
            </ul>
          )}
        </Section>

        <Section title="Context it carries">
          {!carried ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <div className="space-y-3 text-sm">
              <div>
                <p className="font-medium">
                  Memory{" "}
                  <span className="font-normal text-muted-foreground">
                    {carried.memory.enabled ? "on" : "off"}
                  </span>
                </p>
                <p className={carried.memory.global.summary ? "" : "text-muted-foreground"}>
                  {carried.memory.global.summary ?? "No global summary."}
                </p>
                {carried.memory.global.facts.length > 0 && (
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                    {carried.memory.global.facts.map((fact) => (
                      <li key={fact.id}>{fact.text}</li>
                    ))}
                  </ul>
                )}
              </div>
              {handoffs.map((session) => (
                <div key={session.route_key}>
                  <p className="font-medium">Handoff note · {session.route_key}</p>
                  <p className="text-xs whitespace-pre-wrap text-muted-foreground">
                    {session.handoff_note}
                  </p>
                </div>
              ))}
              <div>
                <p className="font-medium">Scheduled jobs</p>
                {carried.crons.length === 0 ? (
                  <p className="text-xs text-muted-foreground">None.</p>
                ) : (
                  <ul className="mt-1 space-y-1 text-xs">
                    {carried.crons.map((cron) => (
                      <li key={cron.id} className="flex items-center gap-1.5">
                        <Clock className="size-3.5 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{cron.label}</span>
                        <span className="text-muted-foreground">{cron.schedule}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </Section>
      </div>
    </aside>
  );
}

function ActivityRow({
  item,
  now,
  toolStatus,
  permissions,
  conversationTitle: title,
}: {
  item: NewioActivity;
  now: number;
  toolStatus: Map<string, string>;
  permissions: Map<string, NewioActivity>;
  conversationTitle: string | null;
}) {
  const time = (
    <span className="shrink-0 text-[11px] text-muted-foreground">{messageTime(item.at)}</span>
  );
  switch (item.type) {
    case "turn_start":
      return (
        <li className="border-t pt-2 first:border-t-0 first:pt-0">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs font-medium">
              Prompted{title ? ` · ${title}` : ""} · {item.route_key}
            </span>
            {time}
          </div>
          <Fold label="What it was given" text={item.text} />
        </li>
      );
    case "thought":
      return (
        <li className="flex gap-2 text-xs text-muted-foreground italic">
          <Brain className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 whitespace-pre-wrap">{item.text}</span>
        </li>
      );
    case "tool_call": {
      const id = typeof item.meta?.tool_call_id === "string" ? item.meta.tool_call_id : "";
      return (
        <li className="flex items-center gap-2 rounded-md bg-muted px-2 py-1 font-mono text-[11px]">
          <Wrench className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{item.text}</span>
          <span className="shrink-0 text-muted-foreground">{toolStatus.get(id) ?? "pending"}</span>
        </li>
      );
    }
    case "tool_update":
      // Folded into its tool call's status
      return null;
    case "permission": {
      const messageId = typeof item.meta?.message_id === "string" ? item.meta.message_id : "";
      const current = permissions.get(messageId);
      // Each request shows once, in its latest state
      if (item.meta?.status !== "pending") return null;
      const settled = current?.meta?.status;
      if (settled === "pending") {
        return (
          <li className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-700 dark:bg-amber-900/30">
            <p className="font-medium">Waiting on you</p>
            <p className="font-mono break-all">{item.text}</p>
            <p className="mt-1 text-muted-foreground">
              Expires in {countdown(item.meta?.expires_at, now)}
              {title ? ` · asked in ${title}` : ""}
            </p>
            <button
              type="button"
              onClick={() => window.opener?.focus()}
              className="mt-1 text-newio-accent hover:underline"
            >
              Answer in Newio — Peek can't
            </button>
          </li>
        );
      }
      return (
        <li className="text-xs text-muted-foreground">
          Permission for <span className="font-mono">{item.text}</span>:{" "}
          {settled === "answered" ? "answered" : "expired, declined"}
        </li>
      );
    }
    case "text":
      return (
        <li className="text-xs">
          <span className="font-medium">
            {item.meta?.posted ? "Said" : "Noted (not posted)"}
            {title ? ` in ${title}` : ""}:
          </span>{" "}
          <span className="whitespace-pre-wrap text-muted-foreground">{item.text}</span>
        </li>
      );
    case "session":
      return (
        <li className="text-[11px] text-muted-foreground">
          {item.text} · {item.route_key}
        </li>
      );
    case "turn_end":
      return null;
  }
}
