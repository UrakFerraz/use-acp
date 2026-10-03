import { useState } from "react";
import type { PeekRoute } from "@/lib/newio/route";
import { PeekWindow } from "./peek-window";

/**
 * Peek inside the page, for when the browser blocked the popup: the same read-only window,
 * covering the view, with a close button in its banner.
 */
export function PeekOverlay({
  ownerId,
  agentId,
  onClose,
}: {
  ownerId: string;
  agentId: string;
  onClose: () => void;
}) {
  const [route, setRoute] = useState<PeekRoute>({
    agentId,
    page: "conversations",
    conversationId: null,
  });
  return (
    <div
      role="dialog"
      aria-label="Peek"
      className="fixed inset-0 z-50 bg-background shadow-2xl sm:inset-4 sm:overflow-hidden sm:rounded-xl sm:border"
    >
      <PeekWindow ownerId={ownerId} route={route} onNavigate={setRoute} onClose={onClose} />
    </div>
  );
}
