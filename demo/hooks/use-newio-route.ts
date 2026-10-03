import { useCallback, useEffect, useState } from "react";
import { type NewioRoute, newioHash, parseNewioHash } from "../lib/newio/route.ts";

/**
 * The Newio route in the URL hash, kept in sync both ways like useFactoryRoute: navigating
 * writes the hash (so back works and a conversation is a link), and a hash change updates it.
 * `null` when the hash is not a Newio route.
 */
export function useNewioRoute(): {
  route: NewioRoute | null;
  navigate: (route: NewioRoute, options?: { replace?: boolean }) => void;
  /** Leaves Newio: drops the hash (a new history entry, so back returns to it) */
  clear: () => void;
} {
  const [route, setRoute] = useState<NewioRoute | null>(() => parseNewioHash(window.location.hash));

  useEffect(() => {
    const onHashChange = () => setRoute(parseNewioHash(window.location.hash));
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = useCallback((next: NewioRoute, options: { replace?: boolean } = {}) => {
    const hash = newioHash(next);
    if (window.location.hash !== hash) {
      if (options.replace) window.history.replaceState(null, "", hash);
      else window.history.pushState(null, "", hash);
    }
    setRoute(next);
  }, []);

  const clear = useCallback(() => {
    if (parseNewioHash(window.location.hash)) {
      window.history.pushState(null, "", `${window.location.pathname}${window.location.search}`);
    }
    setRoute(null);
  }, []);

  return { route, navigate, clear };
}
