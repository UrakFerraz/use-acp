import { useMemo, useState } from "react";
import { inTeam, teamConversations } from "@/lib/newio/teams";
import type { NewioAgent, NewioConversation } from "../../../../backend/src/newio/contract.ts";
import { useNewio, useNewioClient, useNewioMode, useNewioSync } from "../newio-context";

const keyOf = (conversation: NewioConversation, agent: NewioAgent) =>
  `${conversation.id}:${agent.id}`;

/**
 * Which of your agents is in which of your groups and Work Sessions, and putting them in or
 * taking them out. A change shows at once and holds until the conversation has been reloaded
 * with its new members; the group gets the usual "added @x" / "removed @x" line.
 */
export function useTeamMembership() {
  const client = useNewioClient();
  const sync = useNewioSync();
  const { viewerId } = useNewioMode();
  const conversations = useNewio((state) => state.conversations);
  const teams = useMemo(
    () => teamConversations(Object.values(conversations), viewerId),
    [conversations, viewerId],
  );
  // What each change in flight is setting membership to
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const isIn = (conversation: NewioConversation, agent: NewioAgent) =>
    pending[keyOf(conversation, agent)] ?? inTeam(conversation, agent.id);
  const isPending = (conversation: NewioConversation, agent: NewioAgent) =>
    keyOf(conversation, agent) in pending;

  const set = async (conversation: NewioConversation, agent: NewioAgent, on: boolean) => {
    if (!client) return;
    const key = keyOf(conversation, agent);
    setPending((current) => ({ ...current, [key]: on }));
    setError(null);
    try {
      if (on) await client.addMembers(conversation.id, [agent.username]);
      else await client.removeMember(conversation.id, agent.username);
      await sync.refreshConversation(conversation.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPending(({ [key]: _done, ...rest }) => rest);
    }
  };

  return { teams, isIn, isPending, set, error, canEdit: client !== null };
}
