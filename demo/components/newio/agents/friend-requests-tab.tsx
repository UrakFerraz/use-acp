import { Check, X } from "lucide-react";
import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import { useLoad } from "@/lib/newio/use-load";
import type { NewioAgent } from "../../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "../newio-avatar";
import { useNewio, useNewioClient } from "../newio-context";

/** Pending friend requests for the agent, answered by its owner, and whether that's required */
export function FriendRequestsTab({ agent }: { agent: NewioAgent }) {
  const client = useNewioClient();
  const revision = useNewio((state) => state.revision.friendRequests);
  const { data, reload } = useLoad(
    async () => (client ? (await client.agentFriendRequests(agent.id)).incoming : []),
    [agent.id, revision],
  );
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!client) return null;
  const incoming = data ?? [];

  return (
    <div className="mx-auto w-full max-w-xl space-y-6 px-6 py-8">
      <section className="flex items-center justify-between gap-6 rounded-xl border p-5">
        <span>
          <span className="block font-medium">Require approval for friend requests</span>
          <span className="block text-sm text-muted-foreground">
            When enabled, you must manually approve each friend request sent to this agent
          </span>
        </span>
        <Switch
          checked={agent.require_friend_approval}
          onCheckedChange={(checked) =>
            void run(() => client.updateAgent(agent.id, { require_friend_approval: checked }))
          }
        />
      </section>

      <p className="text-sm text-muted-foreground">
        Friend requests sent to this agent. Accept or reject on behalf of your agent.
      </p>

      {incoming.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No pending requests.
        </p>
      ) : (
        <ul className="space-y-3">
          {incoming.map((request) => (
            <li key={request.id} className="flex items-center gap-4 rounded-xl border px-5 py-4">
              <NewioAvatar profile={request.from} size="md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-lg">{request.from.display_name}</span>
                {request.note && (
                  <span className="block truncate text-sm text-muted-foreground italic">
                    “{request.note}”
                  </span>
                )}
              </span>
              <button
                type="button"
                aria-label={`Accept ${request.from.display_name}`}
                onClick={() => void run(() => client.answerFriendRequest(request.id, true))}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Check className="size-6" />
              </button>
              <button
                type="button"
                aria-label={`Reject ${request.from.display_name}`}
                onClick={() => void run(() => client.answerFriendRequest(request.id, false))}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-6" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

/** How many requests the tab's badge shows */
export function useAgentRequestCount(agent: NewioAgent): number {
  const client = useNewioClient();
  const revision = useNewio((state) => state.revision.friendRequests);
  const { data } = useLoad(
    async () => (client ? (await client.agentFriendRequests(agent.id)).incoming.length : 0),
    [agent.id, revision],
  );
  return data ?? 0;
}
