import { useCallback, useEffect, useState } from "react";
import { getObservabilityClient, type ObservabilityClient } from "../lib/observability-api.js";
import type { SessionHistory } from "../lib/observability-merge.js";

/** The most turns one fetch returns; matches how many the in-memory store keeps per session. */
const PAGE_SIZE = 200;

export interface SessionHistoryResult {
  /** null while loading, offline, or when no session is selected */
  history: SessionHistory | null;
  status: "idle" | "loading" | "ok" | "offline";
  /** True when older turns than the ones loaded exist */
  hasOlder: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
  refresh: () => void;
}

interface State {
  sessionId: string | null;
  history: SessionHistory | null;
  status: SessionHistoryResult["status"];
  cursor: string | null;
}

const IDLE: State = { sessionId: null, history: null, status: "idle", cursor: null };

/**
 * One session's saved turns and rollup, for the sheet and the dashboard's turn inspector.
 *
 * It fetches when the session changes, and not otherwise: what happens in this tab after that is
 * already in the live store, and the caller joins the two by turn id.
 */
export function useSessionHistory(
  sessionId: string | null,
  client: ObservabilityClient = getObservabilityClient(),
): SessionHistoryResult {
  const [state, setState] = useState<State>(IDLE);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [token, setToken] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: token is the manual-refresh trigger
  useEffect(() => {
    if (!sessionId) {
      setState(IDLE);
      return;
    }
    let cancelled = false;
    const abort = new AbortController();
    setState({ sessionId, history: null, status: "loading", cursor: null });

    Promise.all([
      client.turns({ sessionId, limit: PAGE_SIZE }, abort.signal),
      client.sessions({ sessionId, limit: 1 }, abort.signal),
    ]).then(
      ([turns, sessions]) => {
        if (cancelled) return;
        setState({
          sessionId,
          history: { turns: turns.turns, rollup: sessions.sessions[0] ?? null },
          status: "ok",
          cursor: turns.nextCursor,
        });
      },
      () => {
        if (!cancelled) setState({ sessionId, history: null, status: "offline", cursor: null });
      },
    );

    return () => {
      cancelled = true;
      abort.abort();
    };
  }, [sessionId, client, token]);

  const loadOlder = useCallback(() => {
    if (!sessionId || !state.cursor || state.sessionId !== sessionId) return;
    setLoadingOlder(true);
    client
      .turns({ sessionId, limit: PAGE_SIZE, before: state.cursor })
      .then(
        (older) => {
          setState((prev) =>
            prev.sessionId !== sessionId || !prev.history
              ? prev
              : {
                  ...prev,
                  history: { ...prev.history, turns: [...prev.history.turns, ...older.turns] },
                  cursor: older.nextCursor,
                },
          );
        },
        () => {},
      )
      .finally(() => setLoadingOlder(false));
  }, [client, sessionId, state.cursor, state.sessionId]);

  // A stale answer for the previous session must never be shown against the new one
  const current = state.sessionId === sessionId ? state : IDLE;
  return {
    history: current.history,
    status: sessionId ? (current.sessionId === sessionId ? current.status : "loading") : "idle",
    hasOlder: current.cursor !== null,
    loadingOlder,
    loadOlder,
    refresh: () => setToken((n) => n + 1),
  };
}
