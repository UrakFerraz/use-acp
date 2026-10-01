import { useEffect, useState } from "react";
import { useEventCallback } from "../../src/hooks/use-event-callback.js";
import {
  getObservabilityClient,
  getObservabilityReporter,
  type ObservabilityClient,
  type ObservabilityReporter,
} from "../lib/observability-api.js";
import { usageUpdateFrom } from "../lib/observability-merge.js";
import { contextPercent } from "../lib/usage.js";

export interface SessionWindows {
  /** Context windows the session spans: its own plus every teammate or factory agent */
  windows: number;
  /** The session's own window as last saved, 0-100; null if its agent reports none */
  rootPercent: number | null;
}

/**
 * What the usage button needs before its sheet is ever opened, from one small request: how many
 * windows the session spans ("+N windows") and how full its own is (so a reloaded tab, whose live
 * store is empty, still shows it). Null until known, and when the backend cannot be reached.
 * Refetched on a save and on a slow timer.
 */
export function useSessionWindows(
  sessionId: string | null,
  options: {
    pollMs?: number;
    client?: ObservabilityClient;
    reporter?: ObservabilityReporter;
  } = {},
): SessionWindows | null {
  const {
    pollMs = 30_000,
    client = getObservabilityClient(),
    reporter = getObservabilityReporter(),
  } = options;
  const [known, setKnown] = useState<(SessionWindows & { sessionId: string }) | null>(null);

  const refresh = useEventCallback(async () => {
    if (!sessionId) return;
    try {
      const { sessions } = await client.sessions({ sessionId, limit: 1 });
      const rollup = sessions[0];
      const percent = contextPercent(
        usageUpdateFrom(rollup?.contextUsed ?? null, rollup?.contextSize ?? null, null),
      );
      setKnown(
        rollup && typeof rollup.contexts === "number"
          ? { sessionId, windows: rollup.contexts, rootPercent: percent }
          : null,
      );
    } catch {
      setKnown(null);
    }
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh reads the latest session itself
  useEffect(() => {
    void refresh();
  }, [sessionId, client]);
  useEffect(() => reporter.subscribe(() => void refresh()), [reporter, refresh]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, pollMs);
    return () => clearInterval(timer);
  }, [pollMs, refresh]);

  // A count fetched for the previous session must not label this one
  if (!known || known.sessionId !== sessionId) return null;
  return { windows: known.windows, rootPercent: known.rootPercent };
}
