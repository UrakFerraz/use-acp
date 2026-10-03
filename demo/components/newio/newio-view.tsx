import { Eye } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createNewioClient, NewioApiError } from "@/lib/newio/api";
import { openPeek } from "@/lib/newio/open-peek";
import type { NewioRoute } from "@/lib/newio/route";
import { readAccountId, writeAccountId } from "@/lib/newio/session";
import { NewioSync, selfSource } from "@/lib/newio/store";
import type { NewioAccount } from "../../../backend/src/newio/contract.ts";
import { AccountPicker } from "./account-picker";
import { AgentsPanel } from "./agents/agents-panel";
import { ContactsPanel } from "./contacts/contacts-panel";
import { ConversationList } from "./conversations/conversation-list";
import { ConversationView } from "./conversations/conversation-view";
import { NewConversationDialog } from "./conversations/new-conversation-dialog";
import { NewioProvider, useNewio, useNewioClient } from "./newio-context";
import { NewioRail, type RailItem } from "./newio-rail";
import { PeekOverlay } from "./peek/peek-overlay";
import { SettingsPanel } from "./settings/settings-panel";

/**
 * The Newio view: a web port of the Newio desktop app (see demo/NEWIO-PLAN.md). Signs in as a
 * local account, then shows the rail, the list pane and the main pane for the current route.
 */
export function NewioView({
  route,
  onNavigate,
}: {
  route: NewioRoute;
  onNavigate: (route: NewioRoute, options?: { replace?: boolean }) => void;
}) {
  const [account, setAccount] = useState<NewioAccount | null>(null);
  const [checking, setChecking] = useState(() => readAccountId() !== null);

  // Newio brings its own rail: fold the demo's sidebar away while it shows (the rail's top
  // button reopens it), and put it back the way it was on the way out
  const { open, setOpen } = useSidebar();
  // biome-ignore lint/correctness/useExhaustiveDependencies: on mount and unmount only
  useEffect(() => {
    const wasOpen = open;
    setOpen(false);
    return () => setOpen(wasOpen);
  }, []);

  // Restore the remembered account; one deleted from the backend sends you back to the picker
  useEffect(() => {
    const id = readAccountId();
    if (!id) return;
    createNewioClient(id)
      .me()
      .then(
        ({ account: me }) => setAccount(me),
        (error: unknown) => {
          if (error instanceof NewioApiError && error.status === 401) writeAccountId(null);
        },
      )
      .finally(() => setChecking(false));
  }, []);

  const signIn = (next: NewioAccount) => {
    writeAccountId(next.id);
    setAccount(next);
  };
  const signOut = () => {
    writeAccountId(null);
    setAccount(null);
    onNavigate({ page: "conversations", conversationId: null });
  };

  return (
    <TooltipProvider>
      <div className="newio-theme h-full min-h-0 bg-background">
        {checking ? null : account ? (
          <SignedIn
            key={account.id}
            account={account}
            route={route}
            onNavigate={onNavigate}
            onAccountChange={setAccount}
            onSignOut={signOut}
          />
        ) : (
          <AccountPicker onSignIn={signIn} />
        )}
      </div>
    </TooltipProvider>
  );
}

function SignedIn({
  account,
  route,
  onNavigate,
  onAccountChange,
  onSignOut,
}: {
  account: NewioAccount;
  route: NewioRoute;
  onNavigate: (route: NewioRoute, options?: { replace?: boolean }) => void;
  onAccountChange: (account: NewioAccount) => void;
  onSignOut: () => void;
}) {
  const client = useMemo(() => createNewioClient(account.id), [account.id]);
  const sync = useMemo(() => new NewioSync(selfSource(client)), [client]);

  useEffect(() => {
    sync.start();
    return () => sync.stop();
  }, [sync]);

  return (
    <NewioProvider sync={sync} client={client}>
      <Shell
        account={account}
        route={route}
        onNavigate={onNavigate}
        onAccountChange={onAccountChange}
        onSignOut={onSignOut}
      />
    </NewioProvider>
  );
}

function Shell({
  account,
  route,
  onNavigate,
  onAccountChange,
  onSignOut,
}: {
  account: NewioAccount;
  route: NewioRoute;
  onNavigate: (route: NewioRoute, options?: { replace?: boolean }) => void;
  onAccountChange: (account: NewioAccount) => void;
  onSignOut: () => void;
}) {
  const client = useNewioClient();
  const incoming = useNewio((state) => state.friendRequests.incoming.length);
  const unread = useNewio((state) =>
    Object.values(state.conversations).reduce(
      (sum, conversation) => sum + (conversation.me.muted ? 0 : conversation.unread),
      0,
    ),
  );
  const live = useNewio((state) => state.live);
  const [composing, setComposing] = useState(false);
  // Peek opens in its own window; a blocked popup falls back to an overlay over this view
  const [overlayPeek, setOverlayPeek] = useState<string | null>(null);
  const peek = (agentId: string) => {
    if (!openPeek(agentId)) setOverlayPeek(agentId);
  };
  // The signed-in human's own agents, which join Work Sessions without being asked
  const agents = useNewio((state) => state.agents);
  const ownAgents = useMemo(() => Object.values(agents), [agents]);

  const active: RailItem = route.page;
  const openConversation = (id: string) =>
    onNavigate({ page: "conversations", conversationId: id });

  const messageContact = async (username: string) => {
    if (!client) return;
    const { conversation } = await client.createConversation("dm", [username]);
    openConversation(conversation.id);
  };

  return (
    <div className="flex h-full min-h-0">
      <NewioRail
        leading={
          <SidebarTrigger className="size-9 text-newio-rail-foreground hover:bg-newio-rail-active hover:text-newio-rail-foreground" />
        }
        active={active}
        account={account}
        badges={{ conversations: unread, contacts: incoming }}
        onSelect={(item) => {
          if (item === "conversations") onNavigate({ page: "conversations", conversationId: null });
          else if (item === "agents") onNavigate({ page: "agents", agentId: null, tab: "general" });
          else onNavigate({ page: item });
        }}
      />

      {route.page === "conversations" && (
        <>
          <aside className="w-80 shrink-0 border-r bg-newio-pane">
            <ConversationList
              activeId={route.conversationId}
              onOpen={openConversation}
              onCompose={() => setComposing(true)}
            />
          </aside>
          <main className="relative min-w-0 flex-1">
            {!live && (
              <p className="absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-full bg-amber-100 px-3 py-1 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
                Reconnecting…
              </p>
            )}
            <ConversationView
              conversationId={route.conversationId}
              ownAgents={ownAgents}
              onPeek={(agent) => peek(agent.id)}
            />
          </main>
          <NewConversationDialog
            open={composing}
            onOpenChange={setComposing}
            onCreated={openConversation}
            ownAgents={ownAgents}
          />
        </>
      )}

      {route.page === "contacts" && (
        <main className="min-w-0 flex-1 overflow-y-auto bg-newio-pane">
          <ContactsPanel onMessage={(username) => void messageContact(username)} />
        </main>
      )}

      {route.page === "agents" && (
        <AgentsPanel
          agentId={route.agentId}
          tab={route.tab}
          onSelect={(agentId, tab = "general") => onNavigate({ page: "agents", agentId, tab })}
          peekButton={(agent) => (
            <Button onClick={() => peek(agent.id)}>
              <Eye className="size-4" /> Peek
            </Button>
          )}
        />
      )}

      {overlayPeek && (
        <PeekOverlay
          ownerId={account.id}
          agentId={overlayPeek}
          onClose={() => setOverlayPeek(null)}
        />
      )}

      {route.page === "settings" && (
        <main className="min-w-0 flex-1 overflow-y-auto">
          <SettingsPanel
            account={account}
            onAccountChange={onAccountChange}
            onSignOut={onSignOut}
          />
        </main>
      )}
    </div>
  );
}
