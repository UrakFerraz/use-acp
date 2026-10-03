import { Eye } from "lucide-react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@/components/theme-provider";
import { usePeekRoute } from "@/hooks/use-peek-route";
import { CLIENT_ID_KEY } from "@/lib/client-id";
import { readAccountId } from "@/lib/newio/session";
import { PeekWindow } from "./peek-window";

/**
 * A Peek window's whole app. demo/index.ts renders this instead of the demo when the URL is a
 * Peek hash, so the window never mounts the demo: it opens no ACP connection, has no sidebar,
 * and holds no write client. It signs in as whoever the main window is (same origin, same
 * localStorage), and the backend only answers an agent's owner.
 */
function PeekApp() {
  const { route, navigate } = usePeekRoute();
  const ownerId = readAccountId();
  if (!route || !ownerId) {
    return (
      <div className="newio-theme flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <Eye className="size-10 text-muted-foreground" strokeWidth={1.25} />
        <p className="font-medium">Nothing to peek at</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          {ownerId
            ? "Open Peek from an agent in the Agents panel."
            : "Sign in to Newio in the main window first, then open Peek from the Agents panel."}
        </p>
      </div>
    );
  }
  return <PeekWindow key={route.agentId} ownerId={ownerId} route={route} onNavigate={navigate} />;
}

export function renderNewioPeek(): void {
  const container = document.getElementById("acp-demo");
  if (!container) return;
  // A popup starts with a copy of its opener's sessionStorage, the hubs' client id included.
  // Peek never talks to a hub, but if this window were later pointed at the demo it would
  // claim that id and take the main tab's agents: drop the copy.
  try {
    sessionStorage.removeItem(CLIENT_ID_KEY);
  } catch {
    // Storage blocked: there is no inherited id to drop
  }
  document.title = "Peek";
  createRoot(container).render(
    <ThemeProvider defaultTheme="system" storageKey="use-acp-demo-theme">
      <PeekApp />
    </ThemeProvider>,
  );
}
