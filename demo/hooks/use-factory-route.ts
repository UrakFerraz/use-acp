import { useCallback, useEffect, useState } from "react";
import { type FactoryRoute, factoryHash, parseFactoryHash } from "../lib/factory-route.js";

/**
 * The factory route in the URL hash, kept in sync both ways: navigating writes the hash (so the
 * back button works), and a hash change -- a link from the chat, the back button -- updates it.
 * `null` when the hash is not a factory route.
 */
export function useFactoryRoute(): {
  route: FactoryRoute | null;
  navigate: (route: FactoryRoute, options?: { replace?: boolean }) => void;
  /** Leaves the factory: drops the hash (a new history entry, so back returns to it) */
  clear: () => void;
} {
  const [route, setRoute] = useState<FactoryRoute | null>(() =>
    parseFactoryHash(window.location.hash),
  );

  useEffect(() => {
    const onHashChange = () => setRoute(parseFactoryHash(window.location.hash));
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = useCallback((next: FactoryRoute, options: { replace?: boolean } = {}) => {
    const hash = factoryHash(next);
    if (window.location.hash !== hash) {
      if (options.replace) window.history.replaceState(null, "", hash);
      else window.history.pushState(null, "", hash);
    }
    setRoute(next);
  }, []);

  const clear = useCallback(() => {
    if (parseFactoryHash(window.location.hash)) {
      window.history.pushState(null, "", `${window.location.pathname}${window.location.search}`);
    }
    setRoute(null);
  }, []);

  return { route, navigate, clear };
}
