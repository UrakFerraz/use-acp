import { useEffect, useMemo, useRef, useState } from "react";
import type { ContextScopeView } from "../../backend/src/contract.ts";
import { useEventCallback } from "../../src/hooks/use-event-callback.js";
import {
  getObservabilityClient,
  getObservabilityReporter,
  type ObservabilityClient,
  type ObservabilityFilters,
  type ObservabilityReporter,
} from "../lib/observability-api.js";
import { overlayPendingContexts } from "../lib/observability-context.js";
import { usePendingRows } from "./use-observability-history.js";

/** The most windows one read returns, which is the backend's own ceiling */
const CONTEXTS_LIMIT = 500;

export interface Contexts {
  status: "loading" | "ok" | "offline";
  /** The most recently active windows matching the filters, newest first */
  contexts: ContextScopeView[];
  /** The list was cut off at the limit: older windows exist that it does not hold */
  truncated: boolean;
  refresh: () => void;
}

/**
 * Every context window matching the filters, across sessions, for comparing engines and models.
 * Refetched when the reporter saves and on a timer, like `useSessionContexts`. What the reporter
 * has not delivered yet is laid on top only when nothing is filtered: the tab cannot tell which
 * of its own rows a harness, vendor or time filter would keep.
 */
export function useContexts(
  filters: ObservabilityFilters = {},
  options: {
    pollMs?: number;
    client?: ObservabilityClient;
    reporter?: ObservabilityReporter;
  } = {},
): Contexts {
  const {
    pollMs = 10_000,
    client = getObservabilityClient(),
    reporter = getObservabilityReporter(),
  } = options;
  const key = JSON.stringify(
    Object.entries(filters)
      .filter(([, value]) => value !== undefined && value !== "")
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  const [state, setState] = useState<{
    key: string;
    status: Contexts["status"];
    contexts: ContextScopeView[];
  }>({ key, status: "loading", contexts: [] });
  const generation = useRef(0);
  const pending = usePendingRows(reporter);

  const refresh = useEventCallback(async () => {
    const mine = ++generation.current;
    setState((prev) => (prev.key === key ? prev : { key, status: "loading", contexts: [] }));
    try {
      const { contexts } = await client.contexts({ ...filters, limit: CONTEXTS_LIMIT });
      if (mine === generation.current) setState({ key, status: "ok", contexts });
    } catch {
      if (mine === generation.current) setState({ key, status: "offline", contexts: [] });
    }
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh reads the latest filters itself
  useEffect(() => {
    void refresh();
  }, [key, client]);

  useEffect(() => reporter.subscribe(() => void refresh()), [reporter, refresh]);

  useEffect(() => {
    const visibleRefresh = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = setInterval(visibleRefresh, pollMs);
    document.addEventListener("visibilitychange", visibleRefresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibleRefresh);
    };
  }, [pollMs, refresh]);

  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  const contexts = useMemo(
    () =>
      state.status === "ok" && key === "[]"
        ? overlayPendingContexts(state.contexts, pending)
        : state.contexts,
    [state.status, state.contexts, key, pending],
  );

  return {
    status: state.status,
    contexts,
    truncated: state.contexts.length >= CONTEXTS_LIMIT,
    refresh: () => void refresh(),
  };
}
