import { useEffect, useMemo, useRef, useState } from "react";
import type { ContextPoint, ContextScopeView } from "../../backend/src/contract.ts";
import { useEventCallback } from "../../src/hooks/use-event-callback.js";
import {
  getObservabilityClient,
  getObservabilityReporter,
  type ObservabilityClient,
  type ObservabilityReporter,
} from "../lib/observability-api.js";
import {
  mergePoints,
  overlayPendingContexts,
  pendingPoints,
} from "../lib/observability-context.js";
import { usePendingRows } from "./use-observability-history.js";

/** Points per timeline fetch: enough for a sparkline and the chart's first screen */
const TIMELINE_PAGE = 500;
/** Contexts one session can list; a factory run has a handful, a team a few more */
const CONTEXTS_LIMIT = 200;

export interface SessionContexts {
  status: "idle" | "loading" | "ok" | "offline";
  /** The database's contexts with undelivered rows laid on top; offline, the tab's own root */
  contexts: ContextScopeView[];
  /** Each context's points, oldest first, pending ones included */
  timelines: Record<string, ContextPoint[]>;
  /** Whether a context has later points than the ones loaded */
  hasMore: (contextId: string) => boolean;
  loadMore: (contextId: string) => void;
  refresh: () => void;
}

interface State {
  sessionId: string | null;
  status: SessionContexts["status"];
  contexts: ContextScopeView[];
  timelines: Record<string, ContextPoint[]>;
  cursors: Record<string, string | null>;
}

const IDLE: State = { sessionId: null, status: "idle", contexts: [], timelines: {}, cursors: {} };

/**
 * Every context window of one session, for the Context Explorer: the list from the database and
 * each context's timeline, refetched whenever the reporter saves (the database just changed) and
 * on a timer, with what the reporter has not delivered yet laid on top so a teammate or factory agent appears
 * the moment it spends. Offline it falls back to `offlineRoot`, the session's own window as this
 * tab knows it.
 */
export function useSessionContexts(
  sessionId: string | null,
  options: {
    offlineRoot?: ContextScopeView | null;
    /** How often to refetch while the page is visible */
    pollMs?: number;
    client?: ObservabilityClient;
    reporter?: ObservabilityReporter;
  } = {},
): SessionContexts {
  const {
    offlineRoot = null,
    pollMs = 10_000,
    client = getObservabilityClient(),
    reporter = getObservabilityReporter(),
  } = options;
  const [state, setState] = useState<State>(IDLE);
  const generation = useRef(0);
  const pending = usePendingRows(reporter);

  const refresh = useEventCallback(async () => {
    const mine = ++generation.current;
    if (!sessionId) {
      setState(IDLE);
      return;
    }
    setState((prev) =>
      prev.sessionId === sessionId ? prev : { ...IDLE, sessionId, status: "loading" },
    );
    try {
      const { contexts } = await client.contexts({ sessionId, limit: CONTEXTS_LIMIT });
      const pages = await Promise.all(
        contexts.map((c) => client.contextTimeline(c.contextId, { limit: TIMELINE_PAGE })),
      );
      if (mine !== generation.current) return;
      setState({
        sessionId,
        status: "ok",
        contexts,
        timelines: Object.fromEntries(pages.map((p) => [p.contextId, p.points])),
        cursors: Object.fromEntries(pages.map((p) => [p.contextId, p.nextCursor])),
      });
    } catch {
      if (mine !== generation.current) return;
      setState({ ...IDLE, sessionId, status: "offline" });
    }
  });

  const loadMore = useEventCallback(async (contextId: string) => {
    const after = state.cursors[contextId];
    if (!after) return;
    const mine = generation.current;
    try {
      const page = await client.contextTimeline(contextId, { limit: TIMELINE_PAGE, after });
      if (mine !== generation.current) return;
      setState((prev) => ({
        ...prev,
        timelines: {
          ...prev.timelines,
          [contextId]: mergePoints(prev.timelines[contextId] ?? [], page.points),
        },
        cursors: { ...prev.cursors, [contextId]: page.nextCursor },
      }));
    } catch {
      // Leave what is loaded; the button stays for another try
    }
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh reads the latest session itself
  useEffect(() => {
    void refresh();
  }, [sessionId, client]);

  useEffect(() => reporter.subscribe(() => void refresh()), [reporter, refresh]);

  // Rows this tab did not send (a Software Factory run posts its agents' from the bridge) reach
  // the database without this tab's reporter ever hearing of them, so poll for them too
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

  const contexts = useMemo(() => {
    if (state.status === "offline") return offlineRoot ? [offlineRoot] : [];
    if (!sessionId) return [];
    return overlayPendingContexts(state.contexts, pending, sessionId);
  }, [state.status, state.contexts, offlineRoot, pending, sessionId]);

  const timelines = useMemo(() => {
    const out: Record<string, ContextPoint[]> = {};
    for (const context of contexts) {
      out[context.contextId] = mergePoints(
        state.timelines[context.contextId] ?? [],
        pendingPoints(pending, context.contextId),
      );
    }
    return out;
  }, [contexts, state.timelines, pending]);

  return {
    status: state.status,
    contexts,
    timelines,
    hasMore: (contextId) => Boolean(state.cursors[contextId]),
    loadMore: (contextId) => void loadMore(contextId),
    refresh: () => void refresh(),
  };
}
