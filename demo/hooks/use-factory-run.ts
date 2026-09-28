import { useEffect, useRef, useState } from "react";
import type {
  FactoryEnvelope,
  FactoryEvent,
  FactoryGateResult,
  FactoryRunDetail,
} from "../../backend/src/contract.ts";
import { useEventCallback } from "../../src/hooks/use-event-callback.js";
import { type FactoryClient, getFactoryClient } from "../lib/factory-api.js";

export type FactoryRunStatus = "loading" | "ok" | "offline";

export interface FactoryRunView {
  status: FactoryRunStatus;
  /** null while loading, offline, or when the backend has no such run */
  detail: FactoryRunDetail | null;
  events: FactoryEvent[];
  envelopes: FactoryEnvelope[];
  gates: FactoryGateResult[];
  refresh: () => void;
}

export interface UseFactoryRunOptions {
  /** How often to poll while the run is "running" */
  pollMs?: number;
  client?: FactoryClient;
}

interface State {
  status: FactoryRunStatus;
  detail: FactoryRunDetail | null;
  events: FactoryEvent[];
  envelopes: FactoryEnvelope[];
  gates: FactoryGateResult[];
}

const INITIAL: State = { status: "loading", detail: null, events: [], envelopes: [], gates: [] };
const EVENTS_PAGE_LIMIT = 200;

/**
 * One run's live detail: the run/phase rows, its events fetched incrementally by cursor (so a
 * long run's feed is never re-downloaded from scratch), and its envelopes/gates refetched in
 * full each tick (they are small and can be revised in place by a fix loop).
 *
 * Polls every `pollMs` while the run is "running", does one more fetch right after it stops
 * being "running" (to catch the final state), then goes quiet.
 */
export function useFactoryRun(
  adwId: string | null | undefined,
  options: UseFactoryRunOptions = {},
): FactoryRunView {
  const { pollMs = 1500, client = getFactoryClient() } = options;

  const [state, setState] = useState<State>(INITIAL);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const cursorRef = useRef<Map<string, number>>(new Map());
  const eventsRef = useRef<Map<string, FactoryEvent[]>>(new Map());
  const wasRunningRef = useRef<Map<string, boolean>>(new Map());

  const refresh = useEventCallback(async () => {
    if (!adwId) return;
    const id = adwId;
    const mine = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;

    try {
      const detail = await client.run(id, abort.signal);
      if (mine !== generation.current) return;
      if (!detail) {
        setState({ status: "ok", detail: null, events: [], envelopes: [], gates: [] });
        wasRunningRef.current.set(id, false);
        return;
      }

      // Follow the cursor forward: keep fetching pages while the backend says there is more.
      let cursor = cursorRef.current.get(id) ?? null;
      let collected = eventsRef.current.get(id) ?? [];
      for (;;) {
        const page = await client.events(
          id,
          { after: cursor ?? undefined, limit: EVENTS_PAGE_LIMIT },
          abort.signal,
        );
        if (mine !== generation.current) return;
        if (page.events.length > 0) collected = [...collected, ...page.events];
        cursor = page.nextCursor;
        if (!page.hasMore) break;
      }
      cursorRef.current.set(id, cursor ?? 0);
      eventsRef.current.set(id, collected);

      const [envelopesRes, gatesRes] = await Promise.all([
        client.envelopes(id, {}, abort.signal),
        client.gates(id, {}, abort.signal),
      ]);
      if (mine !== generation.current) return;

      setState({
        status: "ok",
        detail,
        events: collected,
        envelopes: envelopesRes.envelopes,
        gates: gatesRes.gates,
      });
      wasRunningRef.current.set(id, detail.status === "running");
    } catch {
      if (mine !== generation.current) return;
      setState((prev) => ({ ...prev, status: "offline" }));
    }
  });

  // A new (or cleared) adwId starts clean: no carryover from whatever run was open before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh reads the latest adwId itself
  useEffect(() => {
    if (!adwId) {
      setState(INITIAL);
      return;
    }
    setState(INITIAL);
    cursorRef.current.delete(adwId);
    eventsRef.current.delete(adwId);
    void refresh();
  }, [adwId]);

  useEffect(() => {
    if (!adwId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      timer = setTimeout(async () => {
        // Stop once the run has left "running": the refresh that observed that already caught
        // the final state, so there is nothing left to poll for.
        if (wasRunningRef.current.get(adwId) === false) return;
        await refresh();
        tick();
      }, pollMs);
    };
    tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [adwId, pollMs, refresh]);

  useEffect(
    () => () => {
      generation.current += 1;
      controller.current?.abort();
    },
    [],
  );

  return { ...state, refresh: () => void refresh() };
}
