import { LogOut, UserMinus, UserPlus } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { WorkspaceFolder } from "@/components/workspace-folder";
import type { NewioConversation, NewioProfile } from "../../../../backend/src/newio/contract.ts";
import { canSetWorkingDir } from "../../../../backend/src/newio/rules.ts";
import { NewioAvatar } from "../newio-avatar";
import { useNewio, useNewioClient, useNewioMode } from "../newio-context";

/**
 * Who is in a conversation, and (outside Peek) adding and removing people. Groups take your
 * contacts and your agents; a Work Session only you and your agents.
 */
export function MembersSheet({
  conversation,
  open,
  onOpenChange,
  ownAgents = [],
}: {
  conversation: NewioConversation;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The viewer's own agents, which can join a Work Session without being contacts */
  ownAgents?: NewioProfile[];
}) {
  const { viewerId, readOnly } = useNewioMode();
  const client = useNewioClient();
  const contacts = useNewio((state) => state.contacts);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = conversation.me.role === "admin" || conversation.owner_id === viewerId;
  const memberIds = new Set(conversation.members.map((member) => member.id));

  const addable = useMemo(() => {
    const pool =
      conversation.kind === "work_session"
        ? ownAgents
        : [...contacts, ...ownAgents.filter((agent) => !contacts.some((c) => c.id === agent.id))];
    return pool.filter((profile) => !memberIds.has(profile.id));
  }, [conversation.kind, contacts, ownAgents, memberIds]);

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="newio-theme flex w-full flex-col sm:max-w-sm">
        <SheetHeader>
          <SheetTitle>Members</SheetTitle>
          <SheetDescription>
            {conversation.members.length} {conversation.members.length === 1 ? "member" : "members"}
            {readOnly && " · read-only"}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4">
          {conversation.kind !== "dm" && <WorkingDir conversation={conversation} run={run} />}
          <ul className="space-y-1">
            {conversation.members.map((member) => {
              const ownAgent = member.kind === "agent" && member.owner_id === viewerId;
              const canRemove =
                !readOnly &&
                conversation.kind !== "dm" &&
                member.id !== viewerId &&
                (isAdmin || ownAgent);
              return (
                <li
                  key={member.id}
                  className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted"
                >
                  <NewioAvatar profile={member} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {member.display_name}
                      {member.id === viewerId && (
                        <span className="text-muted-foreground"> (you)</span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      @{member.username}
                      {member.role === "admin" && " · admin"}
                      {member.kind === "agent" &&
                        ` · ${member.notify === "all" ? "all messages" : member.notify}`}
                      {member.kind === "agent" && !member.can_send && " · listen-only"}
                    </span>
                  </span>
                  {canRemove && (
                    <button
                      type="button"
                      aria-label={`Remove ${member.display_name}`}
                      onClick={() =>
                        client && run(() => client.removeMember(conversation.id, member.username))
                      }
                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                    >
                      <UserMinus className="size-4" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          {!readOnly && conversation.kind !== "dm" && addable.length > 0 && (
            <div className="mt-6">
              <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                Add people
              </p>
              <ul className="space-y-1">
                {addable.map((profile) => (
                  <li key={profile.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
                    <NewioAvatar profile={profile} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-sm">{profile.display_name}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        client && run(() => client.addMembers(conversation.id, [profile.username]))
                      }
                    >
                      <UserPlus className="size-3.5" /> Add
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        </div>
        {!readOnly && conversation.kind !== "dm" && (
          <div className="border-t p-4">
            <Button
              variant="ghost"
              className="w-full text-destructive hover:text-destructive"
              onClick={() =>
                run(async () => {
                  const self = conversation.members.find((member) => member.id === viewerId);
                  if (self && client) await client.removeMember(conversation.id, self.username);
                  onOpenChange(false);
                })
              }
            >
              <LogOut className="size-4" /> Leave conversation
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/**
 * Where the conversation's agents work. Its admins, its maker and the human whose agent made it
 * pick a folder or put each agent back in its own; everyone else sees which it is.
 */
function WorkingDir({
  conversation,
  run,
}: {
  conversation: NewioConversation;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const { viewerId, readOnly } = useNewioMode();
  const client = useNewioClient();
  const agents = useNewio((state) => state.agents);
  const dir = conversation.working_dir ?? null;
  const viewer = conversation.members.find((member) => member.id === viewerId);
  const owner = conversation.members.find((member) => member.id === conversation.owner_id);
  const canSet =
    !readOnly && !!viewer && canSetWorkingDir(viewer, conversation.me.role, owner ?? null);
  // One session for everything: a shared agent can't open one in this folder
  const shared = conversation.members.filter(
    (member) => agents[member.id]?.runtime?.session_mode === "shared",
  );

  return (
    <section className="mb-5 space-y-2">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Working directory
      </p>
      {canSet && client ? (
        <>
          <WorkspaceFolder
            label="Folder its agents work in"
            value={dir ?? ""}
            onApply={(path) => void run(() => client.setWorkingDir(conversation.id, path))}
          />
          {dir && (
            <Button
              variant="link"
              size="sm"
              className="h-auto px-0 text-xs"
              onClick={() => void run(() => client.setWorkingDir(conversation.id, null))}
            >
              Use each agent's own folder
            </Button>
          )}
        </>
      ) : (
        <p className="font-mono text-xs break-all">
          {dir ?? <span className="font-sans text-muted-foreground">Each agent's own folder</span>}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {dir
          ? "Agents here work in this folder, each in a session of its own for this conversation. Changing it starts them fresh there."
          : "Each agent works in its own folder, from its Runtime tab."}
      </p>
      {dir && shared.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {shared.map((agent) => agent.display_name).join(", ")}{" "}
          {shared.length === 1
            ? "runs one shared session and keeps its"
            : "run one shared session each and keep their"}{" "}
          own folder.
        </p>
      )}
    </section>
  );
}
