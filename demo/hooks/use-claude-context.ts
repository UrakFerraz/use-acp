import { useEffect, useRef, useState } from "react";
import { useEventCallback } from "../../src/hooks/use-event-callback.js";
import { type ClaudeContextReport, parseContextReport } from "../lib/claude-context.js";

/** How to ask the chat's session for its `/context` report, when it can be asked at all */
export interface ContextProbe {
  /** Sends `/context` as an aside and resolves with the agent's reply text */
  ask: () => Promise<string>;
  /** A turn is running: the agent cannot be asked until it ends */
  busy: boolean;
}

export interface ClaudeContext {
  /**
   * `off`: this session has no report to ask for. `waiting`: a turn is running and nothing was
   * read yet. `error`: the last ask failed; an earlier report, if any, is still in `report`.
   */
  status: "off" | "waiting" | "loading" | "ok" | "error";
  report: ClaudeContextReport | null;
  /** When `report` was read */
  updatedAt: number | null;
  error: string | null;
  /** A turn is running, so `report` is from before it */
  busy: boolean;
  refresh: () => void;
}

interface State {
  sessionId: string | null;
  report: ClaudeContextReport | null;
  updatedAt: number | null;
  error: string | null;
  loading: boolean;
}

const EMPTY: State = {
  sessionId: null,
  report: null,
  updatedAt: null,
  error: null,
  loading: false,
};

/**
 * A Claude session's `/context` report, kept current while `enabled`: read when enabled, again
 * each time a turn ends, and on `refresh()`. The agent answers it between turns only, so during
 * one the last report stays, marked `busy`. One ask at a time; a report never outlives its
 * session.
 */
export function useClaudeContext(
  sessionId: string | null,
  probe: ContextProbe | null,
  enabled: boolean,
): ClaudeContext {
  const [state, setState] = useState<State>(EMPTY);
  const asking = useRef(false);
  const current = useRef(sessionId);
  current.current = sessionId;
  const busy = probe?.busy ?? false;
  const on = enabled && probe !== null && sessionId !== null;

  const read = useEventCallback(async () => {
    if (!on || !probe || probe.busy || asking.current) return;
    const asked = sessionId;
    asking.current = true;
    setState((prev) => ({
      ...(prev.sessionId === asked ? prev : EMPTY),
      sessionId: asked,
      loading: true,
    }));
    try {
      const report = parseContextReport(await probe.ask());
      if (current.current !== asked) return;
      setState((prev) =>
        report
          ? { sessionId: asked, report, updatedAt: Date.now(), error: null, loading: false }
          : { ...prev, error: "The agent did not answer with a context report", loading: false },
      );
    } catch (error) {
      if (current.current !== asked) return;
      const message = error instanceof Error ? error.message : String(error);
      setState((prev) => ({ ...prev, error: message, loading: false }));
    } finally {
      asking.current = false;
      // The session changed while this one was being asked: its read was skipped, so do it now
      if (current.current !== asked) void read();
    }
  });

  // When enabled, when the session changes, and each time a turn ends
  // biome-ignore lint/correctness/useExhaustiveDependencies: read() reads the latest of everything itself
  useEffect(() => {
    void read();
  }, [on, sessionId, busy]);

  const mine = state.sessionId === sessionId ? state : EMPTY;
  const status = !on
    ? "off"
    : mine.loading
      ? "loading"
      : mine.error
        ? "error"
        : mine.report
          ? "ok"
          : busy
            ? "waiting"
            : "loading";
  return {
    status,
    report: on ? mine.report : null,
    updatedAt: on ? mine.updatedAt : null,
    error: on ? mine.error : null,
    busy,
    refresh: () => void read(),
  };
}
