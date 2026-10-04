import { Bot, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { runtimeStatus } from "@/lib/newio/agent-types";
import { shortDate } from "@/lib/newio/format";
import type { AgentTab } from "@/lib/newio/route";
import { cn } from "@/lib/utils";
import type { NewioAgent } from "../../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "../newio-avatar";
import { useNewio, useNewioSync } from "../newio-context";
import { AgentDetail } from "./agent-detail";
import { RegisterAgentForm } from "./register-agent-form";

/**
 * The Agents panel: the agents you own on the left ("+" registers another), the selected one's
 * detail on the right. With none selected it shows the registration form, as Newio does.
 */
export function AgentsPanel({
  agentId,
  tab,
  onSelect,
  peekButton,
}: {
  agentId: string | null;
  tab: AgentTab;
  onSelect: (agentId: string | null, tab?: AgentTab) => void;
  /** Renders the header's Peek button for an agent */
  peekButton?: (agent: NewioAgent) => ReactNode;
}) {
  const sync = useNewioSync();
  const agents = useNewio((state) => state.agents);
  const list = Object.values(agents).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const selected = agentId ? agents[agentId] : undefined;

  return (
    <>
      <aside className="flex w-80 shrink-0 flex-col border-r bg-newio-pane">
        <header className="flex h-16 shrink-0 items-center justify-between border-b px-4">
          <h2 className="text-lg font-semibold">Agents</h2>
          <button
            type="button"
            aria-label="Register an agent"
            onClick={() => onSelect(null)}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-newio-pane-active hover:text-foreground"
          >
            <Plus className="size-5" />
          </button>
        </header>
        {list.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
            <Bot className="size-10" strokeWidth={1.25} />
            <p className="font-medium text-foreground">No agents yet</p>
            <p className="text-sm">Agents you own will appear here</p>
          </div>
        ) : (
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {list.map((agent) => {
              const status = runtimeStatus(agent.runtime?.status);
              return (
                <li key={agent.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(agent.id)}
                    className={cn(
                      "flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-newio-pane-active",
                      agent.id === agentId && "bg-newio-pane-active",
                    )}
                  >
                    <NewioAvatar profile={agent} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px]">{agent.display_name}</span>
                      <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                        <span
                          className={cn("size-2 rounded-full", status.tone)}
                          title={status.label}
                        />
                        Created {shortDate(agent.created_at)}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>
      <main className="min-w-0 flex-1">
        {selected ? (
          <AgentDetail
            key={selected.id}
            agent={selected}
            tab={tab}
            onTab={(next) => onSelect(selected.id, next)}
            actions={peekButton?.(selected)}
            onDeleted={() => onSelect(null)}
          />
        ) : (
          <RegisterAgentForm
            onRegistered={async (agent) => {
              await sync.refreshAgents();
              onSelect(agent.id, "runtime");
            }}
          />
        )}
      </main>
    </>
  );
}
