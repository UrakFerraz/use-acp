import {
  ArrowLeftRight,
  Bell,
  BellOff,
  Check,
  FolderOpen,
  Pencil,
  Pin,
  PinOff,
  Users,
  X,
} from "lucide-react";
import { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { conversationTitle, isStale } from "@/lib/newio/conversation";
import { cn } from "@/lib/utils";
import { displayFolder } from "@/lib/workspace-folder";
import type { NewioConversation, NewioMember } from "../../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "../newio-avatar";
import { useNewioClient, useNewioMode } from "../newio-context";
import { AgentControlMenu, AgentControlSubmenu } from "./agent-control-menu";
import { ConversationIcon } from "./conversation-list";

/** Agents shown in the header; past this, one fewer and a "+N" list of the rest */
const MAX_AGENTS = 6;

function AgentAvatar({ agent }: { agent: NewioMember }) {
  return <NewioAvatar profile={agent} size="sm" className="rounded-xl ring-2 ring-background" />;
}

/**
 * The conversation's top bar: icon, title (renamable), member count, and on the right the
 * agents in it (past six behind a "+N" list), the bell and the members button. A Work Session's
 * owner can convert it to a group. In a read-only view only the members button remains (as in
 * Peek's screenshot).
 */
export function ConversationHeader({
  conversation,
  onOpenMembers,
  onPeek,
}: {
  conversation: NewioConversation;
  onOpenMembers: () => void;
  /** Opens an agent's Peek window, from its control menu */
  onPeek?: (agent: NewioMember) => void;
}) {
  const { viewerId, readOnly } = useNewioMode();
  const client = useNewioClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const title = conversationTitle(conversation, viewerId);
  const canRename =
    !readOnly &&
    conversation.kind !== "dm" &&
    (conversation.me.role === "admin" || conversation.owner_id === viewerId);
  const agents = conversation.members.filter(
    (member) => member.kind === "agent" && member.id !== viewerId,
  );
  const visible = agents.length > MAX_AGENTS ? agents.slice(0, MAX_AGENTS - 1) : agents;
  const more = agents.slice(visible.length);

  const rename = async () => {
    const next = draft.trim();
    setEditing(false);
    if (client && next && next !== title) await client.renameConversation(conversation.id, next);
  };

  return (
    <header className="flex h-16 shrink-0 items-center gap-3 border-b px-6">
      <ConversationIcon conversation={conversation} viewerId={viewerId} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {editing ? (
            <form
              className="flex items-center gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                void rename();
              }}
            >
              <input
                // biome-ignore lint/a11y/noAutofocus: the user just asked to rename
                autoFocus
                value={draft}
                maxLength={100}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => event.key === "Escape" && setEditing(false)}
                className="rounded border bg-background px-2 py-0.5 font-semibold outline-none focus:ring-2 focus:ring-ring"
              />
              <button type="submit" aria-label="Save title" className="p-1 text-muted-foreground">
                <Check className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Cancel"
                onClick={() => setEditing(false)}
                className="p-1 text-muted-foreground"
              >
                <X className="size-4" />
              </button>
            </form>
          ) : (
            <>
              <h2 className="truncate font-semibold">{title}</h2>
              {canRename && (
                <button
                  type="button"
                  aria-label="Rename"
                  onClick={() => {
                    setDraft(title);
                    setEditing(true);
                  }}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Pencil className="size-3.5" />
                </button>
              )}
            </>
          )}
          {!readOnly &&
            conversation.kind === "work_session" &&
            conversation.owner_id === viewerId && (
              <button
                type="button"
                onClick={() => client?.convertToGroup(conversation.id)}
                className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
              >
                <ArrowLeftRight className="size-3.5" /> Convert to group
              </button>
            )}
        </div>
        {conversation.kind !== "dm" && (
          <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <span className="shrink-0">{conversation.members.length} members</span>
            {conversation.working_dir && (
              <span
                className="flex min-w-0 items-center gap-1"
                title={`Its agents work in ${conversation.working_dir}`}
              >
                · <FolderOpen className="size-3 shrink-0" />
                <span className="truncate font-mono">
                  {displayFolder(conversation.working_dir)}
                </span>
              </span>
            )}
            {isStale(conversation) && (
              <span className="shrink-0">· stale: no messages for 14 days</span>
            )}
          </p>
        )}
      </div>

      {!readOnly && agents.length > 0 && (
        <div className="flex -space-x-2">
          {visible.map((agent) =>
            // Only an agent's owner controls it; anyone else just sees who's here
            agent.owner_id === viewerId ? (
              <AgentControlMenu
                key={agent.id}
                agent={agent}
                conversation={conversation}
                onPeek={onPeek ? () => onPeek(agent) : undefined}
              >
                <AgentAvatar agent={agent} />
              </AgentControlMenu>
            ) : (
              <span key={agent.id} title={agent.display_name}>
                <AgentAvatar agent={agent} />
              </span>
            ),
          )}
          {more.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`${more.length} more agents`}
                  className="flex size-8 items-center justify-center rounded-xl bg-muted text-xs font-medium text-muted-foreground ring-2 ring-background hover:text-foreground"
                >
                  +{more.length}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="newio-theme w-60">
                {more.map((agent) => (
                  <AgentControlSubmenu
                    key={agent.id}
                    agent={agent}
                    conversation={conversation}
                    onPeek={onPeek ? () => onPeek(agent) : undefined}
                  >
                    <NewioAvatar profile={agent} size="xs" />
                    <span className="truncate">{agent.display_name}</span>
                  </AgentControlSubmenu>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
      {!readOnly && (
        <button
          type="button"
          aria-label={conversation.me.pinned ? "Unpin" : "Pin"}
          title={conversation.me.pinned ? "Pinned" : "Pin to the top"}
          onClick={() =>
            client?.setMembership(conversation.id, { pinned: !conversation.me.pinned })
          }
          className={cn(
            "rounded-md p-1.5 hover:text-foreground",
            conversation.me.pinned ? "text-newio-accent" : "text-muted-foreground",
          )}
        >
          {conversation.me.pinned ? <PinOff className="size-5" /> : <Pin className="size-5" />}
        </button>
      )}
      {!readOnly && (
        <button
          type="button"
          aria-label={conversation.me.muted ? "Unmute" : "Mute"}
          title={conversation.me.muted ? "Muted" : "Notifications on"}
          onClick={() => client?.setMembership(conversation.id, { muted: !conversation.me.muted })}
          className="rounded-md p-1.5 text-muted-foreground hover:text-foreground"
        >
          {conversation.me.muted ? <BellOff className="size-5" /> : <Bell className="size-5" />}
        </button>
      )}
      <button
        type="button"
        aria-label="Members"
        onClick={onOpenMembers}
        className="rounded-md p-1.5 text-muted-foreground hover:text-foreground"
      >
        <Users className="size-5" />
      </button>
    </header>
  );
}
