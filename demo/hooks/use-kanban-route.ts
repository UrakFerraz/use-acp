import { useCallback, useEffect, useState } from "react";
import { type KanbanRoute, kanbanHash, parseKanbanHash } from "../lib/kanban/route.js";

/**
 * The kanban route in the URL hash, kept in sync both ways: navigating writes the hash (so the
 * back button works), and a hash change -- a link to a card, the back button -- updates it.
 * `null` when the hash is not a kanban route.
 */
export function useKanbanRoute(): {
  route: KanbanRoute | null;
  navigate: (route: KanbanRoute, options?: { replace?: boolean }) => void;
  /** Leaves the kanban: drops the hash (a new history entry, so back returns to it) */
  clear: () => void;
} {
  const [route, setRoute] = useState<KanbanRoute | null>(() =>
    parseKanbanHash(window.location.hash),
  );

  useEffect(() => {
    const onHashChange = () => setRoute(parseKanbanHash(window.location.hash));
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = useCallback((next: KanbanRoute, options: { replace?: boolean } = {}) => {
    const hash = kanbanHash(next);
    if (window.location.hash !== hash) {
      if (options.replace) window.history.replaceState(null, "", hash);
      else window.history.pushState(null, "", hash);
    }
    setRoute(next);
  }, []);

  const clear = useCallback(() => {
    if (parseKanbanHash(window.location.hash)) {
      window.history.pushState(null, "", `${window.location.pathname}${window.location.search}`);
    }
    setRoute(null);
  }, []);

  return { route, navigate, clear };
}
