import { useEffect, useRef, useState } from "react";
import type {
  FactoryEnvelope,
  FactoryEvent,
  FactoryEventType,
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
export const EVENTS_PAGE_LIMIT = 500;

/**
 * An envelope or a gate row is only ever written right before one of these events, so the side
 * tables are refetched when a poll brings one in, never on a quiet tick (upstream's rule).
 */
export const SIDE_TABLE_EVENTS: ReadonlySet<FactoryEventType> = new Set([
  "gate_pass",
  "gate_fail",
  "handoff",
  "agent_end",
  "phase_end",
  "error",
]);

/**
 * One run's live trace: its run/phase rows, its events followed forward by cursor (a long run's
 * feed is never re-downloaded), and its envelopes and gates, refetched only when an event says
 * they changed.
 *
 * Polls every `pollMs` while the run is "running" and the page is visible, does one last fetch
 * right after the run leaves "running" (to drain the final events), then goes quiet: a finished
 * run's trace never changes again.
 */
export function useFactoryRun(
  adwId: string | null | undefined,
  options: UseFactoryRunOptions = {},
): FactoryRunView {
  const { pollMs = 1000, client = getFactoryClient() } = options;

  const [state, setState] = useState<State>(INITIAL);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const inflight = useRef(false);
  const cursor = useRef<number | null>(null);
  const events = useRef<FactoryEvent[]>([]);
  const sides = useRef<{ envelopes: FactoryEnvelope[]; gates: FactoryGateResult[] } | null>(null);
  const running = useRef<boolean | undefined>(undefined);

  const refresh = useEventCallback(async (force = false) => {
    if (!adwId || (inflight.current && !force)) return;
    const id = adwId;
    const mine = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    inflight.current = true;

    try {
      const detail = await client.run(id, abort.signal);
      if (mine !== generation.current) return;
      if (!detail) {
        running.current = false;
        setState({ status: "ok", detail: null, events: [], envelopes: [], gates: [] });
        return;
      }

      // Follow the cursor forward while the backend says there is more.
      const fresh: FactoryEvent[] = [];
      let after = cursor.current;
      for (;;) {
        const page = await client.events(
          id,
          { after: after ?? undefined, limit: EVENTS_PAGE_LIMIT },
          abort.signal,
        );
        if (mine !== generation.current) return;
        fresh.push(...page.events);
        after = page.nextCursor;
        if (!page.hasMore) break;
      }
      cursor.current = after;
      if (fresh.length) events.current = [...events.current, ...fresh];

      if (!sides.current || force || fresh.some((e) => SIDE_TABLE_EVENTS.has(e.type))) {
        const [envelopes, gates] = await Promise.all([
          client.envelopes(id, {}, abort.signal),
          client.gates(id, {}, abort.signal),
        ]);
        if (mine !== generation.current) return;
        sides.current = { envelopes: envelopes.envelopes, gates: gates.gates };
      }

      running.current = detail.status === "running";
      setState({
        status: "ok",
        detail,
        events: events.current,
        envelopes: sides.current.envelopes,
        gates: sides.current.gates,
      });
    } catch {
      if (mine !== generation.current) return;
      setState((prev) => ({ ...prev, status: "offline" }));
    } finally {
      if (mine === generation.current) inflight.current = false;
    }
  });

  // A new (or cleared) adwId starts clean: no carryover from whatever run was open before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh reads the latest adwId itself
  useEffect(() => {
    generation.current += 1;
    controller.current?.abort();
    inflight.current = false;
    cursor.current = null;
    events.current = [];
    sides.current = null;
    running.current = undefined;
    setState(INITIAL);
    if (adwId) void refresh();
  }, [adwId]);

  useEffect(() => {
    if (!adwId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      timer = setTimeout(async () => {
        // A finished run: the fetch that saw it finish already drained its last events.
        if (running.current === false) return;
        if (document.visibilityState === "visible") await refresh();
        tick();
      }, pollMs);
    };
    tick();
    const onVisible = () => {
      if (document.visibilityState === "visible" && running.current) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [adwId, pollMs, refresh]);

  useEffect(
    () => () => {
      generation.current += 1;
      controller.current?.abort();
    },
    [],
  );

  return { ...state, refresh: () => void refresh(true) };
}
