import { Eye, PanelRightOpen, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createPeekClient, peekSource } from "@/lib/newio/peek-api";
import type { PeekRoute } from "@/lib/newio/route";
import { NewioSync } from "@/lib/newio/store";
import type { NewioAccount } from "../../../../backend/src/newio/contract.ts";
import { ContactsPanel } from "../contacts/contacts-panel";
import { ConversationList } from "../conversations/conversation-list";
import { ConversationView } from "../conversations/conversation-view";
import { NewioProvider, useNewio } from "../newio-context";
import { NewioRail } from "../newio-rail";
import { PeekActivityPanel } from "./peek-activity-panel";

/**
 * Peek: the agent's own view of Newio, for its owner, read-only. The same panes as the main
 * view, fed by the Peek API as the agent sees things and with no client to write with — plus
 * the activity panel on the right. Runs in its own window (peek-app.tsx) or, when the browser
 * blocks popups, as an overlay (peek-overlay.tsx).
 */
export function PeekWindow({
  ownerId,
  route,
  onNavigate,
  onClose,
}: {
  ownerId: string;
  route: PeekRoute;
  onNavigate: (route: PeekRoute) => void;
  /** Present in the overlay, which has no window to close */
  onClose?: () => void;
}) {
  const { agentId } = route;
  const client = useMemo(() => createPeekClient(ownerId, agentId), [ownerId, agentId]);
  const sync = useMemo(() => new NewioSync(peekSource(client)), [client]);
  const [agent, setAgent] = useState<NewioAccount | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    sync.start();
    return () => sync.stop();
  }, [sync]);

  if (error) {
    return (
      <div className="newio-theme flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <Eye className="size-10 text-muted-foreground" strokeWidth={1.25} />
        <p className="font-medium">Can't peek at this agent</p>
        <p className="max-w-sm text-sm text-muted-foreground">{error}</p>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-sm text-newio-accent hover:underline"
          >
            Close
          </button>
        )}
      </div>
    );
  }

  return (
    <TooltipProvider>
      <NewioProvider sync={sync} client={null}>
        <AgentProfile client={client} onAgent={setAgent} onError={setError} />
        <div className="newio-theme flex h-full min-h-0 flex-col bg-background">
          <div className="relative flex shrink-0 items-center justify-center gap-2 bg-newio-banner px-4 py-2 text-sm font-medium">
            <Eye className="size-4" />
            <span>Viewing as {agent?.display_name ?? "…"} — Read-only</span>
            {onClose && (
              <button
                type="button"
                aria-label="Close Peek"
                onClick={onClose}
                className="absolute right-3 rounded p-1 hover:bg-background/60"
              >
                <X className="size-4" />
              </button>
            )}
          </div>
          {agent && (
            <PeekBody agent={agent} client={client} route={route} onNavigate={onNavigate} />
          )}
        </div>
      </NewioProvider>
    </TooltipProvider>
  );
}

/** Loads the agent's profile, again whenever the stream says an account changed */
function AgentProfile({
  client,
  onAgent,
  onError,
}: {
  client: ReturnType<typeof createPeekClient>;
  onAgent: (agent: NewioAccount) => void;
  onError: (message: string) => void;
}) {
  // Conversations refetch on account.updated, so their identity is a cheap "something changed"
  const conversations = useNewio((state) => state.conversations);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload when accounts change
  useEffect(() => {
    client.profile().then(
      ({ agent }) => {
        onAgent(agent);
        document.title = `Peek — ${agent.display_name}`;
      },
      (err: Error & { status?: number }) =>
        onError(
          err.status === 401
            ? "Sign in to Newio in the main window first."
            : err.status === 403
              ? "Only an agent's owner can peek at it."
              : err.status === 404
                ? "This agent no longer exists."
                : err.message,
        ),
    );
  }, [client, conversations]);
  return null;
}

function PeekBody({
  agent,
  client,
  route,
  onNavigate,
}: {
  agent: NewioAccount;
  client: ReturnType<typeof createPeekClient>;
  route: PeekRoute;
  onNavigate: (route: PeekRoute) => void;
}) {
  const [showActivity, setShowActivity] = useState(true);
  const incoming = useNewio((state) => state.friendRequests.incoming.length);
  const unread = useNewio((state) =>
    Object.values(state.conversations).reduce((sum, conversation) => sum + conversation.unread, 0),
  );
  const open = (conversationId: string) =>
    onNavigate({ agentId: agent.id, page: "conversations", conversationId });

  return (
    <div className="flex min-h-0 flex-1">
      <NewioRail
        // The agent has no Agents or Settings panels of its own
        items={["conversations", "contacts"]}
        active={route.page}
        account={agent}
        badges={{ conversations: unread, contacts: incoming }}
        onSelect={(item) =>
          onNavigate(
            item === "contacts"
              ? { agentId: agent.id, page: "contacts" }
              : { agentId: agent.id, page: "conversations", conversationId: null },
          )
        }
      />
      {route.page === "conversations" ? (
        <>
          <aside className="w-72 shrink-0 border-r bg-newio-pane">
            <ConversationList activeId={route.conversationId} onOpen={open} />
          </aside>
          <main className="min-w-0 flex-1">
            <ConversationView conversationId={route.conversationId} />
          </main>
        </>
      ) : (
        <main className="min-w-0 flex-1 overflow-y-auto bg-newio-pane">
          <ContactsPanel />
        </main>
      )}
      {showActivity ? (
        <PeekActivityPanel
          agentId={agent.id}
          client={client}
          onOpenConversation={open}
          onCollapse={() => setShowActivity(false)}
        />
      ) : (
        <button
          type="button"
          aria-label="Show activity"
          onClick={() => setShowActivity(true)}
          className="flex w-10 shrink-0 items-start justify-center border-l pt-5 text-muted-foreground hover:text-foreground"
        >
          <PanelRightOpen className="size-5" />
        </button>
      )}
    </div>
  );
}
