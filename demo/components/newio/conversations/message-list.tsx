import { AlertCircle, ArrowDown, Brain, FileText, Loader2, Wrench } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Streamdown } from "streamdown";
import { useStickToBottom } from "@/hooks/use-stick-to-bottom";
import { dayLabel, fileSize, messageTime } from "@/lib/newio/format";
import { threadItems } from "@/lib/newio/grouping";
import { linkMentions, MENTION_HREF } from "@/lib/newio/mentions";
import { cn } from "@/lib/utils";
import type {
  NewioAttachment,
  NewioConversation,
  NewioMember,
  NewioMessage,
  NewioProfile,
} from "../../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "../newio-avatar";
import { useNewio, useNewioMode, useNewioSync } from "../newio-context";
import { PermissionRequestCard } from "./permission-request-card";

const EMPTY: NewioMessage[] = [];
/** Who a message is from once its sender left the conversation or was deleted */
const GONE = "Former member";

/** Thoughts and tool calls show only while the owner has them turned on for this conversation */
function shown(message: NewioMessage, sender: NewioProfile | undefined): boolean {
  const member = sender as Partial<NewioMember> | undefined;
  if (message.kind === "thought") return !!member?.show_thoughts;
  if (message.kind === "tool_call") return !!member?.show_tool_calls;
  return true;
}

/** Markdown with @mentions drawn as Newio's teal chips */
const MessageBody = memo(function MessageBody({
  body,
  usernames,
}: {
  body: string;
  usernames: string[];
}) {
  const text = useMemo(() => linkMentions(body, usernames), [body, usernames]);
  return (
    <div className="newio-markdown text-[15px] leading-relaxed [&_p]:my-0.5 [&_pre]:my-2">
      <Streamdown
        components={{
          a: ({ href, children }) => {
            const at = href?.indexOf(MENTION_HREF) ?? -1;
            if (href && at >= 0) {
              return (
                <span className="rounded bg-newio-mention px-0.5 font-medium text-newio-mention-foreground">
                  {children}
                </span>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="text-newio-accent underline"
              >
                {children}
              </a>
            );
          },
        }}
      >
        {text}
      </Streamdown>
    </div>
  );
});

function Attachments({ attachments }: { attachments: NewioAttachment[] }) {
  const source = useNewioSync().source;
  if (attachments.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-2">
      {attachments.map((attachment) =>
        attachment.mime.startsWith("image/") ? (
          <a
            key={attachment.key}
            href={source.attachmentUrl(attachment.key)}
            target="_blank"
            rel="noreferrer"
            className="block overflow-hidden rounded-lg border"
          >
            <img
              src={source.attachmentUrl(attachment.key)}
              alt={attachment.filename}
              className="max-h-64 max-w-xs object-cover"
            />
          </a>
        ) : (
          <a
            key={attachment.key}
            href={source.attachmentUrl(attachment.key, true)}
            className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted"
          >
            <FileText className="size-4 text-muted-foreground" />
            <span className="max-w-56 truncate">{attachment.filename}</span>
            <span className="text-xs text-muted-foreground">{fileSize(attachment.size)}</span>
          </a>
        ),
      )}
    </div>
  );
}

/** One message under its sender's header, by kind */
function MessageContent({ message, usernames }: { message: NewioMessage; usernames: string[] }) {
  const pending = message.meta.pending === true;
  const failed = message.meta.failed === true;

  if (message.kind === "thought") {
    return (
      <div className="my-1 flex gap-2 rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground italic">
        <Brain className="mt-0.5 size-4 shrink-0" />
        <span className="whitespace-pre-wrap">{message.body}</span>
      </div>
    );
  }
  if (message.kind === "tool_call") {
    const status = typeof message.meta.status === "string" ? message.meta.status : null;
    return (
      <div className="my-1 inline-flex max-w-full items-center gap-2 rounded-md bg-muted px-2.5 py-1 font-mono text-xs text-muted-foreground">
        <Wrench className="size-3.5 shrink-0" />
        <span className="truncate">{message.body}</span>
        {status && <span className="shrink-0 opacity-70">· {status}</span>}
      </div>
    );
  }

  return (
    <div className={cn(pending && "opacity-60")}>
      {message.body && <MessageBody body={message.body} usernames={usernames} />}
      <Attachments attachments={message.attachments} />
      {failed && (
        <p className="mt-1 flex items-center gap-1 text-xs text-destructive">
          <AlertCircle className="size-3.5" /> Not sent
        </p>
      )}
    </div>
  );
}

/**
 * The thread: day separators, each sender's run under one avatar and name, system lines on
 * their own. Opens on the last message and stays there as messages arrive and content settles
 * (highlighted code, loaded images) unless the reader has scrolled up, when a button jumps back
 * to the latest. Sending your own message always jumps there. Loads older pages when the top
 * comes into view.
 */
export function MessageList({ conversation }: { conversation: NewioConversation }) {
  const sync = useNewioSync();
  const { viewerId, readOnly } = useNewioMode();
  const thread = useNewio((state) => state.threads[conversation.id]);
  const contacts = useNewio((state) => state.contacts);
  const messages = thread?.messages ?? EMPTY;
  const items = useMemo(() => threadItems(messages), [messages]);
  const usernames = useMemo(
    () => conversation.members.map((member) => member.username),
    [conversation.members],
  );
  const people = useMemo(() => {
    const index = new Map<string, NewioProfile>();
    for (const contact of contacts) index.set(contact.id, contact);
    for (const member of conversation.members) index.set(member.id, member);
    return index;
  }, [contacts, conversation.members]);

  // Pinned to the last message while the reader is there, following content as it grows
  const { scrollRef, contentRef, atBottom, onScroll, scrollToBottom } = useStickToBottom(
    conversation.id,
  );
  const previousHeight = useRef(0);
  const loadingOlder = useRef(false);
  const newestId = useRef<string | undefined>(undefined);
  const [unseen, setUnseen] = useState(false);

  // An older page keeps the reader's place; a new last message either jumps there (your own)
  // or, while reading further up, says there's more below without yanking the view
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs whenever the rows change
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (loadingOlder.current) {
      el.scrollTop += el.scrollHeight - previousHeight.current;
      loadingOlder.current = false;
    }
    const newest = messages.findLast((message) => shown(message, people.get(message.sender_id)));
    if (newest && newest.id !== newestId.current) {
      if (newest.sender_id === viewerId && !readOnly) scrollToBottom();
      else if (!atBottom) setUnseen(true);
    }
    newestId.current = newest?.id;
  }, [items]);

  useEffect(() => {
    if (atBottom) setUnseen(false);
  }, [atBottom]);

  const handleScroll = () => {
    onScroll();
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop < 80 && thread?.nextBefore && !thread.loading) {
      loadingOlder.current = true;
      previousHeight.current = el.scrollHeight;
      void sync.loadOlder(conversation.id);
    }
  };

  const nameOf = (id: string) => people.get(id)?.display_name ?? GONE;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {!atBottom && (
        <button
          type="button"
          onClick={() => scrollToBottom("smooth")}
          className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-newio-accent px-3 py-1.5 text-xs font-medium text-newio-accent-foreground shadow-md"
        >
          {unseen ? "New messages" : "Jump to latest"} <ArrowDown className="size-3.5" />
        </button>
      )}
      <div ref={scrollRef} onScroll={handleScroll} className="min-h-0 flex-1 overflow-y-auto">
        {/* min-h-full (not h-full) so the bottom padding always counts toward the scroll height */}
        <div ref={contentRef} className="min-h-full px-6 py-4">
          {thread?.loading && (
            <div className="flex justify-center py-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
            </div>
          )}
          {thread?.loaded && thread.nextBefore === null && (
            <p className="py-3 text-center text-sm text-muted-foreground">
              Beginning of conversation
            </p>
          )}
          {items.map((item) => {
            if (item.type === "day") {
              return (
                <p key={item.key} className="py-3 text-center text-sm text-muted-foreground">
                  {dayLabel(item.iso)}
                </p>
              );
            }
            if (item.type === "system") {
              return (
                <p key={item.key} className="py-1.5 text-center text-xs text-muted-foreground">
                  <span className="font-medium">{nameOf(item.message.sender_id)}</span>{" "}
                  {item.message.body} · {messageTime(item.message.created_at)}
                </p>
              );
            }
            const sender = people.get(item.senderId);
            const first = item.messages[0];
            return (
              <div key={item.key} className="flex gap-3 py-2">
                {sender ? (
                  <NewioAvatar profile={sender} size="md" className="mt-0.5" />
                ) : (
                  <span className="size-10 shrink-0 rounded-full bg-muted" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline gap-2">
                    <span className="font-semibold">{sender?.display_name ?? GONE}</span>
                    {first && (
                      <span className="text-xs text-muted-foreground">
                        {messageTime(first.created_at)}
                      </span>
                    )}
                  </p>
                  {item.messages
                    .filter((message) => shown(message, sender))
                    .map((message) => (
                      <div key={message.id}>
                        {message.kind === "permission_request" ? (
                          <PermissionRequestCard message={message} />
                        ) : (
                          <MessageContent message={message} usernames={usernames} />
                        )}
                      </div>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
