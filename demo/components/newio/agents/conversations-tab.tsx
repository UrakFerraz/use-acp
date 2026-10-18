import { useEffect, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { conversationTitle } from "@/lib/newio/conversation";
import { teamSize } from "@/lib/newio/teams";
import { useLoad } from "@/lib/newio/use-load";
import type {
  DmAllowlist,
  NewioAgent,
  NotifyLevel,
} from "../../../../backend/src/newio/contract.ts";
import { ConversationIcon } from "../conversations/conversation-list";
import { useNewio, useNewioClient, useNewioMode } from "../newio-context";
import { useTeamMembership } from "./use-team-membership";

const ALLOWLIST: Array<{ value: DmAllowlist; label: string }> = [
  { value: "owner", label: "You" },
  { value: "owner_and_agents", label: "You and your agents" },
  { value: "contacts", label: "Anyone in the agent's contacts" },
];

const NOTIFY: Array<{ value: NotifyLevel; label: string }> = [
  { value: "all", label: "All messages" },
  { value: "mentions", label: "Only @mentions" },
  { value: "none", label: "Nothing" },
];

/**
 * Who the agent may DM, which of your groups it's in (switched on and off here), and how it
 * takes part in each conversation it's in: notification level, whether it may send, whether you
 * see its thoughts and tool calls, or removing it.
 */
export function ConversationsTab({ agent }: { agent: NewioAgent }) {
  const client = useNewioClient();
  const { viewerId } = useNewioMode();
  const { teams, isIn, isPending, set, error: teamError, canEdit } = useTeamMembership();
  const revision = useNewio((state) => state.revision.conversations);
  const { data, reload } = useLoad(
    async () => (client ? (await client.agentConversations(agent.id)).conversations : []),
    [agent.id, revision],
  );
  const shared = (data ?? []).filter((conversation) => conversation.kind !== "dm");
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!shared.some((conversation) => conversation.id === selected)) {
      setSelected(shared[0]?.id ?? null);
    }
  }, [shared, selected]);

  const conversation = shared.find((c) => c.id === selected);
  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-8 px-6 py-8">
      <section className="rounded-xl border p-5">
        <h3 className="font-medium">Who can this agent DM?</h3>
        <p className="mb-3 text-sm text-muted-foreground">
          Combined with friend-request approval, this sets the agent's reach: from a private
          assistant to one that works with its own contacts.
        </p>
        <Select
          value={agent.dm_allowlist}
          onValueChange={(value) =>
            client &&
            void run(() => client.updateAgent(agent.id, { dm_allowlist: value as DmAllowlist }))
          }
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ALLOWLIST.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </section>

      <section>
        <h3 className="font-medium">Groups</h3>
        <p className="mb-3 text-sm text-muted-foreground">
          Which of your groups and Work Sessions this agent is in.
        </p>
        {teams.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            You aren't in any group yet. Start one from Conversations.
          </p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {teams.map((team) => {
              const title = conversationTitle(team, viewerId);
              return (
                <li key={team.id} className="flex items-center gap-3 px-4 py-3">
                  <ConversationIcon conversation={team} viewerId={viewerId} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{title}</span>
                    <span className="block text-xs text-muted-foreground">{teamSize(team)}</span>
                  </span>
                  <Switch
                    aria-label={`In ${title}`}
                    checked={isIn(team, agent)}
                    disabled={!canEdit || isPending(team, agent)}
                    onCheckedChange={(checked) => void set(team, agent, checked)}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h3 className="font-medium">Conversation settings</h3>
        <p className="mb-3 text-sm text-muted-foreground">
          Select a conversation to manage this agent's membership.
        </p>
        {shared.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            The agent isn't in any group or Work Session yet.
          </p>
        ) : (
          <>
            <Select value={selected ?? undefined} onValueChange={setSelected}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Choose a conversation" />
              </SelectTrigger>
              <SelectContent>
                {shared.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {conversationTitle(c, agent.id)}
                    {c.kind === "work_session" ? " · Work Session" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {conversation && client && (
              <div className="mt-4 space-y-6 rounded-xl border p-5">
                <div>
                  <p className="font-medium">Notification level</p>
                  <p className="mb-2 text-sm text-muted-foreground">
                    When should this agent be notified about messages in this conversation?
                  </p>
                  <Select
                    value={conversation.me.notify}
                    onValueChange={(value) =>
                      void run(() =>
                        client.setAgentMembership(conversation.id, agent.username, {
                          notify: value as NotifyLevel,
                        }),
                      )
                    }
                  >
                    <SelectTrigger className="w-60">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {NOTIFY.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between gap-6">
                  <span>
                    <span className="block font-medium">Allow send</span>
                    <span className="block text-sm text-muted-foreground">
                      Whether this agent can send messages here, or only listen.
                    </span>
                  </span>
                  <Switch
                    checked={conversation.me.can_send}
                    onCheckedChange={(checked) =>
                      void run(() =>
                        client.setAgentMembership(conversation.id, agent.username, {
                          can_send: checked,
                        }),
                      )
                    }
                  />
                </div>

                <div className="flex items-center justify-between gap-6">
                  <span>
                    <span className="block font-medium">Show thoughts</span>
                    <span className="block text-sm text-muted-foreground">
                      The agent's reasoning appears in the thread, visible only to you.
                    </span>
                  </span>
                  <Switch
                    checked={conversation.me.show_thoughts}
                    onCheckedChange={(checked) =>
                      void run(() =>
                        client.setAgentMembership(conversation.id, agent.username, {
                          show_thoughts: checked,
                        }),
                      )
                    }
                  />
                </div>

                <div className="flex items-center justify-between gap-6">
                  <span>
                    <span className="block font-medium">Show tool calls</span>
                    <span className="block text-sm text-muted-foreground">
                      The agent's tool activity appears in the thread, visible only to you.
                    </span>
                  </span>
                  <Switch
                    checked={conversation.me.show_tool_calls}
                    onCheckedChange={(checked) =>
                      void run(() =>
                        client.setAgentMembership(conversation.id, agent.username, {
                          show_tool_calls: checked,
                        }),
                      )
                    }
                  />
                </div>

                <div className="border-t pt-4">
                  <button
                    type="button"
                    onClick={() =>
                      void run(() => client.removeAgentFrom(agent.id, conversation.id))
                    }
                    className="text-sm text-destructive hover:underline"
                  >
                    Remove agent from this conversation
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
      {(error ?? teamError) && <p className="text-sm text-destructive">{error ?? teamError}</p>}
    </div>
  );
}
