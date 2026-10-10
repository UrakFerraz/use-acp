import { useMemo } from "react";
import {
  childrenByTurn,
  detailsByTurn,
  type LiveSession,
  mergeSessionView,
  type TurnRow,
  turnRows,
} from "../lib/observability-merge.js";
import { type SessionHistoryResult, useSessionHistory } from "./use-session-history.js";

export interface SessionTurns {
  rows: TurnRow[];
  /** The saved turns joined with the live store, for latency and the like */
  view: LiveSession;
  history: SessionHistoryResult;
}

/**
 * One session's turns as the inspectors list them: what the database saved, joined by turn id to
 * what this tab holds, with a team turn's members attached. The dashboard's Turns tab and the
 * chat's usage sheet read the same rows this way.
 */
export function useSessionTurns(sessionId: string | null, live: LiveSession): SessionTurns {
  const history = useSessionHistory(sessionId);
  const { sessionUsage, turnUsages, turnTimings } = live;
  const saved = history.history;
  const view = useMemo(
    () => mergeSessionView(saved, { sessionUsage, turnUsages, turnTimings }),
    [saved, sessionUsage, turnUsages, turnTimings],
  );
  const rows = useMemo(
    () =>
      turnRows(
        view.turnUsages,
        view.turnTimings,
        childrenByTurn(saved?.turns ?? []),
        detailsByTurn(saved?.turns ?? []),
      ),
    [view, saved],
  );
  return { rows, view, history };
}
