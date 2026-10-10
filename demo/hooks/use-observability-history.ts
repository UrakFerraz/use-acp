import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type {
  FiltersResponse,
  GroupBy,
  SessionRollup,
  SessionTotals,
  SummaryResponse,
} from "../../backend/src/contract.ts";
import { useEventCallback } from "../../src/hooks/use-event-callback.js";
import {
  getObservabilityClient,
  getObservabilityReporter,
  type ObservabilityClient,
  type ObservabilityReporter,
} from "../lib/observability-api.js";
import type { ObservabilityEventRow } from "../lib/observability-events.js";

/** "loading" until the first answer, then "ok", or "offline" when the backend cannot be reached. */
export type HistoryStatus = "loading" | "ok" | "offline";

export interface ObservabilityHistory {
  status: HistoryStatus;
  /** null unless `status` is "ok": offline, the caller falls back to what its tab holds */
  sessions: SessionRollup[] | null;
  /** Every session the filters match, added up by the database: the list is cut off at a limit */
  totals: SessionTotals | null;
  summary: SummaryResponse | null;
  options: FiltersResponse | null;
  /** When the last successful fetch finished, kept while offline so the UI can say how stale */
  lastUpdatedAt: number | null;
  refresh: () => void;
}

export interface UseObservabilityHistoryOptions {
  agentId?: string;
  model?: string;
  harness?: string;
  vendor?: string;
  effort?: string;
  /** ISO start of the time range; everything saved since then */
  from?: string;
  groupBy: GroupBy;
  /** How often to refetch while the page is visible */
  pollMs?: number;
  client?: ObservabilityClient;
  reporter?: ObservabilityReporter;
}

interface State {
  status: HistoryStatus;
  sessions: SessionRollup[] | null;
  totals: SessionTotals | null;
  summary: SummaryResponse | null;
  options: FiltersResponse | null;
  lastUpdatedAt: number | null;
}

const INITIAL: State = {
  status: "loading",
  sessions: null,
  totals: null,
  summary: null,
  options: null,
  lastUpdatedAt: null,
};

/**
 * The dashboard's history from the database, kept fresh three ways: it refetches when the filters
 * change, right after the reporter saves something, and on a timer while the page is visible.
 *
 * Each fetch supersedes the last. An answer that arrives after a newer request began is thrown
 * away, so a slow response to an old filter can never overwrite a fast one for the current filter.
 */
export function useObservabilityHistory(
  options: UseObservabilityHistoryOptions,
): ObservabilityHistory {
  const {
    agentId,
    model,
    harness,
    vendor,
    effort,
    from,
    groupBy,
    pollMs = 15_000,
    client = getObservabilityClient(),
    reporter = getObservabilityReporter(),
  } = options;

  const [state, setState] = useState<State>(INITIAL);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const refresh = useEventCallback(async () => {
    const mine = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const filters = { agentId, model, harness, vendor, effort, from };

    try {
      const [sessions, summary, filterOptions] = await Promise.all([
        client.sessions(filters, abort.signal),
        client.summary(groupBy, filters, abort.signal),
        client.filters(abort.signal),
      ]);
      if (mine !== generation.current) return;
      setState({
        status: "ok",
        sessions: sessions.sessions,
        totals: sessions.totals ?? null,
        summary,
        options: filterOptions,
        lastUpdatedAt: Date.now(),
      });
    } catch {
      if (mine !== generation.current) return;
      setState((prev) => ({ ...INITIAL, status: "offline", lastUpdatedAt: prev.lastUpdatedAt }));
    }
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh reads the latest filters itself
  useEffect(() => {
    void refresh();
  }, [agentId, model, harness, vendor, effort, from, groupBy]);

  // A save means the database just changed, so what is on screen is already out of date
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
      controller.current?.abort();
    },
    [],
  );

  return { ...state, refresh: () => void refresh() };
}

/** The rows the reporter has not delivered yet, re-rendering the caller as they come and go. */
export function usePendingRows(
  reporter: ObservabilityReporter = getObservabilityReporter(),
): ObservabilityEventRow[] {
  return useSyncExternalStore(reporter.subscribePending, reporter.pending, reporter.pending);
}
