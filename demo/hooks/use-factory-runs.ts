import { useEffect, useRef, useState } from "react";
import type { FactoryRunSummary } from "../../backend/src/contract.ts";
import { useEventCallback } from "../../src/hooks/use-event-callback.js";
import {
  type FactoryClient,
  type FactoryRunFilters,
  getFactoryClient,
} from "../lib/factory-api.js";

/** "loading" until the first answer, then "ok", or "offline" when the backend cannot be reached. */
export type FactoryRunsStatus = "loading" | "ok" | "offline";

export interface FactoryRuns {
  status: FactoryRunsStatus;
  /** null unless `status` is "ok": offline, the caller keeps showing the last runs it had */
  runs: FactoryRunSummary[] | null;
  refresh: () => void;
}

export interface UseFactoryRunsOptions {
  filters?: FactoryRunFilters;
  /** How often to poll while at least one returned run is "running" */
  activePollMs?: number;
  /** How often to poll otherwise */
  idlePollMs?: number;
  client?: FactoryClient;
}

interface State {
  status: FactoryRunsStatus;
  runs: FactoryRunSummary[] | null;
}

const INITIAL: State = { status: "loading", runs: null };

/**
 * The runs list, polled at one of two rates: fast while any run in the last answer is still
 * "running" (so the list catches phase transitions promptly), slow otherwise. Each fetch
 * schedules the next one itself, once it lands, so the rate can change from one poll to the
 * next without a stale timer left running at the old rate. Paused while the page is hidden.
 */
export function useFactoryRuns(options: UseFactoryRunsOptions = {}): FactoryRuns {
  const {
    filters,
    activePollMs = 2000,
    idlePollMs = 15_000,
    client = getFactoryClient(),
  } = options;

  const [state, setState] = useState<State>(INITIAL);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const hasActiveRun = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposed = useRef(false);

  const refresh = useEventCallback(async () => {
    const mine = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;

    try {
      const response = await client.runs(filters, abort.signal);
      if (mine !== generation.current) return;
      hasActiveRun.current = response.runs.some((run) => run.status === "running");
      setState({ status: "ok", runs: response.runs });
    } catch {
      if (mine !== generation.current) return;
      setState((prev) => ({ status: "offline", runs: prev.runs }));
    } finally {
      if (mine === generation.current) scheduleNext();
    }
  });

  const scheduleNext = useEventCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    if (disposed.current) return;
    const delay = hasActiveRun.current ? activePollMs : idlePollMs;
    timer.current = setTimeout(() => {
      if (document.visibilityState === "visible") void refresh();
      // Hidden: the visibilitychange listener below refreshes as soon as it is visible again.
    }, delay);
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh reads the latest filters itself
  useEffect(() => {
    void refresh();
  }, [filters?.status, filters?.acpSessionId, filters?.includeArchived, filters?.before]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  useEffect(
    () => () => {
      disposed.current = true;
      generation.current += 1;
      controller.current?.abort();
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return { ...state, refresh: () => void refresh() };
}
