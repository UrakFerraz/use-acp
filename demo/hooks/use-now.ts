import { useEffect, useState } from "react";

/**
 * The current time, re-rendering every `intervalMs` only while `active` -- a finished run's
 * waterfall never needs the clock, so it never re-renders for it.
 */
export function useNow(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [active, intervalMs]);
  return now;
}
