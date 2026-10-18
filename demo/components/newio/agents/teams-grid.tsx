import { Checkbox } from "@/components/ui/checkbox";
import { conversationTitle } from "@/lib/newio/conversation";
import { teamSize } from "@/lib/newio/teams";
import { ConversationIcon } from "../conversations/conversation-list";
import { NewioAvatar } from "../newio-avatar";
import { useNewio, useNewioMode } from "../newio-context";
import { useTeamMembership } from "./use-team-membership";

/**
 * The Agents panel's Teams grid: your agents down the side, the groups and Work Sessions you're
 * in across the top, ticked where the agent is a member. Ticking puts the agent in, unticking
 * takes it out. An agent's name opens its Conversations tab.
 */
export function TeamsGrid({ onOpenAgent }: { onOpenAgent: (agentId: string) => void }) {
  const { viewerId } = useNewioMode();
  const agents = useNewio((state) => state.agents);
  const list = Object.values(agents).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const { teams, isIn, isPending, set, error, canEdit } = useTeamMembership();

  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="px-8 pt-6 pb-4 max-md:px-4">
        <h2 className="text-2xl font-semibold">Teams</h2>
        <p className="text-sm text-muted-foreground">
          Which of your agents is in each group you're in. Tick to add, untick to remove; the group
          sees who added or removed them.
        </p>
      </header>
      {teams.length === 0 ? (
        <p className="mx-8 rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground max-md:mx-4">
          You aren't in any group yet. Start one from Conversations.
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-8 pb-8 max-md:px-4">
          <table className="border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 border-b bg-background" />
                {teams.map((conversation) => {
                  const title = conversationTitle(conversation, viewerId);
                  return (
                    <th
                      key={conversation.id}
                      scope="col"
                      className="border-b px-3 pb-3 align-bottom font-normal"
                    >
                      <span className="flex w-32 flex-col items-center gap-1.5">
                        <ConversationIcon
                          conversation={conversation}
                          viewerId={viewerId}
                          size="sm"
                        />
                        <span className="max-w-full truncate font-medium" title={title}>
                          {title}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {teamSize(conversation)}
                        </span>
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {list.map((agent) => (
                <tr key={agent.id}>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 border-b bg-background py-2 pr-4 text-left font-normal"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenAgent(agent.id)}
                      className="flex items-center gap-2.5 hover:underline"
                    >
                      <NewioAvatar profile={agent} size="sm" />
                      <span className="max-w-48 truncate">{agent.display_name}</span>
                    </button>
                  </th>
                  {teams.map((conversation) => (
                    <td key={conversation.id} className="border-b px-3 py-2 text-center">
                      <Checkbox
                        aria-label={`${agent.display_name} in ${conversationTitle(conversation, viewerId)}`}
                        checked={isIn(conversation, agent)}
                        disabled={!canEdit || isPending(conversation, agent)}
                        onCheckedChange={(checked) =>
                          void set(conversation, agent, checked === true)
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        </div>
      )}
    </div>
  );
}
