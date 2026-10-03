import { useCallback, useEffect, useState } from "react";
import { type PeekRoute, parsePeekHash, peekHash } from "../lib/newio/route.ts";

/** A Peek window's route in its URL hash, kept in sync both ways (see lib/newio/route.ts) */
export function usePeekRoute(): {
  route: PeekRoute | null;
  navigate: (route: PeekRoute) => void;
} {
  const [route, setRoute] = useState<PeekRoute | null>(() => parsePeekHash(window.location.hash));

  useEffect(() => {
    const onHashChange = () => setRoute(parsePeekHash(window.location.hash));
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = useCallback((next: PeekRoute) => {
    const hash = peekHash(next);
    if (window.location.hash !== hash) window.history.pushState(null, "", hash);
    setRoute(next);
  }, []);

  return { route, navigate };
}
