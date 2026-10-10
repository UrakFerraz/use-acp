import { ChevronDown, ChevronRight, Search, Sparkles, SquarePen, Users } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  conversationTitle,
  dmPeer,
  isStale,
  previewLine,
  sectionConversations,
} from "@/lib/newio/conversation";
import { listTime } from "@/lib/newio/format";
import { cn } from "@/lib/utils";
import type { NewioConversation } from "../../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "../newio-avatar";
import { useNewio, useNewioMode } from "../newio-context";

/** The square icon a group or Work Session shows in place of an avatar */
export function ConversationIcon({
  conversation,
  viewerId,
  size = "md",
}: {
  conversation: NewioConversation;
  viewerId: string;
  size?: "sm" | "md";
}) {
  const peer = dmPeer(conversation, viewerId);
  if (peer) return <NewioAvatar profile={peer} size={size === "sm" ? "sm" : "md"} />;
  const Icon = conversation.kind === "work_session" ? Sparkles : Users;
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground",
        size === "sm" ? "size-8" : "size-10",
      )}
    >
      <Icon className={size === "sm" ? "size-4" : "size-5"} strokeWidth={1.75} />
    </span>
  );
}

function Section({
  title,
  count,
  children,
  defaultOpen = true,
}: {
  title: string;
  count?: number;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className="py-1">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 px-4 py-1.5 text-[13px] text-muted-foreground hover:text-foreground max-md:px-3"
        aria-expanded={open}
      >
        <Chevron className="size-3.5" />
        <span className="font-medium">{title}</span>
        {count !== undefined && count > 0 && <span className="text-xs">{count}</span>}
      </button>
      {open && <ul>{children}</ul>}
    </section>
  );
}

function Row({
  conversation,
  active,
  onOpen,
}: {
  conversation: NewioConversation;
  active: boolean;
  onOpen: () => void;
}) {
  const { viewerId } = useNewioMode();
  const title = conversationTitle(conversation, viewerId);
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "flex w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-newio-pane-active max-md:gap-2.5 max-md:px-3 max-md:py-1.5",
          active && "bg-newio-pane-active",
        )}
      >
        <ConversationIcon conversation={conversation} viewerId={viewerId} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[15px]",
                conversation.unread > 0 && "font-semibold",
              )}
            >
              {title}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {isStale(conversation) ? "Stale" : listTime(conversation.last_message_at)}
            </span>
          </span>
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
              {previewLine(conversation, viewerId)}
            </span>
            {conversation.unread > 0 && !conversation.me.muted && (
              <span className="min-w-5 shrink-0 rounded-full bg-newio-accent px-1.5 text-center text-[11px] leading-5 font-semibold text-newio-accent-foreground">
                {conversation.unread > 99 ? "99+" : conversation.unread}
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

/**
 * The Conversations pane: search, then Pinned / Direct Messages / Groups / Work Sessions, each
 * collapsible with its count, newest activity first.
 */
export function ConversationList({
  activeId,
  onOpen,
  onCompose,
}: {
  activeId: string | null;
  onOpen: (id: string) => void;
  /** Absent in a read-only view */
  onCompose?: () => void;
}) {
  const { viewerId } = useNewioMode();
  const conversations = useNewio((state) => state.conversations);
  const status = useNewio((state) => state.status);
  const [query, setQuery] = useState("");
  const sections = useMemo(
    () => sectionConversations(Object.values(conversations), viewerId, query),
    [conversations, viewerId, query],
  );
  const empty = Object.keys(conversations).length === 0;

  const rows = (list: NewioConversation[]) =>
    list.map((conversation) => (
      <Row
        key={conversation.id}
        conversation={conversation}
        active={conversation.id === activeId}
        onOpen={() => onOpen(conversation.id)}
      />
    ));

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-16 shrink-0 items-center justify-between px-4 max-md:h-12 max-md:px-3">
        <h2 className="text-lg font-semibold max-md:text-base">Conversations</h2>
        {onCompose && (
          <button
            type="button"
            onClick={onCompose}
            aria-label="New conversation"
            className="rounded-md p-1.5 text-muted-foreground hover:bg-newio-pane-active hover:text-foreground"
          >
            <SquarePen className="size-5" />
          </button>
        )}
      </header>
      <div className="border-b px-4 pb-3 max-md:px-3 max-md:pb-2">
        <label className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm">
          <Search className="size-4 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search conversations..."
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {status === "connecting" && empty && (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">Loading…</p>
        )}
        {status !== "connecting" && empty && (
          <p className="px-6 py-8 text-center text-sm text-muted-foreground">
            No conversations yet.
            {onCompose && " Add a contact, then start a DM, a group or a Work Session."}
          </p>
        )}
        {!empty && (
          <>
            <Section title="Pinned" defaultOpen>
              {rows(sections.pinned)}
            </Section>
            <Section title="Direct Messages" count={sections.dms.length}>
              {rows(sections.dms)}
            </Section>
            <Section title="Groups" count={sections.groups.length}>
              {rows(sections.groups)}
            </Section>
            <Section title="Work Sessions" count={sections.workSessions.length}>
              {rows(sections.workSessions)}
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
