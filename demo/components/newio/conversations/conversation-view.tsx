import { MessageSquare } from "lucide-react";
import { useEffect, useState } from "react";
import type { NewioMember, NewioProfile } from "../../../../backend/src/newio/contract.ts";
import { parseMentions } from "../../../../backend/src/newio/mentions.ts";
import { useNewio, useNewioClient, useNewioMode, useNewioSync } from "../newio-context";
import { Composer } from "./composer";
import { ConversationHeader } from "./conversation-header";
import { MembersSheet } from "./members-sheet";
import { MessageList } from "./message-list";

const NOBODY: string[] = [];

/**
 * One open conversation: header, thread and composer. In a read-only view (Peek) the composer
 * is replaced by a notice, and nothing here can write.
 */
export function ConversationView({
  conversationId,
  ownAgents,
  onPeek,
}: {
  conversationId: string | null;
  ownAgents?: NewioProfile[];
  onPeek?: (agent: NewioMember) => void;
}) {
  const sync = useNewioSync();
  const client = useNewioClient();
  const { viewerId, readOnly } = useNewioMode();
  const conversation = useNewio((state) =>
    conversationId ? state.conversations[conversationId] : undefined,
  );
  const ready = useNewio((state) => state.status !== "connecting");
  const workingIds = useNewio((state) =>
    conversationId ? (state.working[conversationId] ?? NOBODY) : NOBODY,
  );
  const [membersOpen, setMembersOpen] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reopen when the conversation appears
  useEffect(() => {
    void sync.open(conversation ? conversationId : null);
    return () => {
      void sync.open(null);
    };
  }, [sync, conversationId, !!conversation]);

  if (!conversationId || !conversation) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <MessageSquare className="size-10" strokeWidth={1.25} />
        <p className="text-sm">
          {conversationId && ready ? "This conversation isn't available." : "Select a conversation"}
        </p>
      </div>
    );
  }

  const send = async (body: string, files: File[]) => {
    if (!client) return;
    const id = crypto.randomUUID();
    sync.addPending({
      id,
      conversation_id: conversation.id,
      sender_id: viewerId,
      kind: "text",
      body,
      mentions: parseMentions(body),
      // The files show once uploaded, on the confirmed copy
      attachments: [],
      visible_to: null,
      meta: {},
      created_at: new Date().toISOString(),
      edited_at: null,
    });
    try {
      const keys: string[] = [];
      for (const file of files)
        keys.push((await client.upload(conversation.id, file)).attachment.key);
      const { message } = await client.sendMessage(conversation.id, {
        id,
        body,
        attachments: keys,
      });
      sync.confirm(message);
    } catch (error) {
      sync.fail(conversation.id, id);
      throw error;
    }
  };

  const working = conversation.members.filter((member) => workingIds.includes(member.id));
  const status =
    working.length > 0 ? (
      <span className="flex items-center gap-1.5">
        <span className="flex gap-0.5">
          {[0, 1, 2].map((dot) => (
            <span
              key={dot}
              className="size-1.5 animate-bounce rounded-full bg-muted-foreground"
              style={{ animationDelay: `${dot * 150}ms` }}
            />
          ))}
        </span>
        {working.map((member) => member.display_name).join(" and ")}{" "}
        {working.length > 1 ? "are" : "is"} working
      </span>
    ) : null;

  return (
    <div className="flex h-full min-w-0 flex-col">
      <ConversationHeader
        conversation={conversation}
        onOpenMembers={() => setMembersOpen(true)}
        onPeek={onPeek}
      />
      {/* Fresh per conversation, so each one opens on its own last message */}
      <MessageList key={`thread:${conversation.id}`} conversation={conversation} />
      <Composer
        key={conversation.id}
        conversation={conversation}
        viewerId={viewerId}
        onSend={send}
        status={status}
        disabledReason={
          readOnly
            ? "Read-only — messages can't be sent from Peek"
            : !conversation.me.can_send
              ? "You can't send messages in this conversation"
              : null
        }
      />
      <MembersSheet
        conversation={conversation}
        open={membersOpen}
        onOpenChange={setMembersOpen}
        ownAgents={ownAgents}
      />
    </div>
  );
}
