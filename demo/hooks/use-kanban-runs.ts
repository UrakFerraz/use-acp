import { useEffect, useMemo, useRef, useState } from "react";
import type { FactoryRunSummary } from "../../backend/src/contract.ts";
import type { KanbanCard } from "../../backend/src/kanban/contract.ts";
import { type FactoryClient, getFactoryClient } from "../lib/factory-api.js";
import { type RunCommit, runCommits } from "../lib/kanban/progress.js";

export interface KanbanRunInfo {
  run: FactoryRunSummary | null;
  /** Null until the run has finished and its commits were read */
  commits: RunCommit[] | null;
}

/**
 * The factory runs behind the board's cards, by run id, for the cards' progress bars and the
 * Review cards' commits. A run still going is refetched every `pollMs` while the page is
 * visible; a finished one is fetched once, then its events once for the commits, and never again
 * (a finished run's trace doesn't change).
 */
export function useKanbanRuns(
  cards: KanbanCard[],
  options: { pollMs?: number; client?: FactoryClient } = {},
): Map<string, KanbanRunInfo> {
  const { pollMs = 2000, client = getFactoryClient() } = options;
  const [runs, setRuns] = useState<Map<string, KanbanRunInfo>>(new Map());
  const known = useRef(runs);
  known.current = runs;

  // Stable across polls that bring the same run ids
  const ids = useMemo(
    () => [...new Set(cards.flatMap((card) => (card.adw_run_id ? [card.adw_run_id] : [])))].sort(),
    [cards],
  );
  const key = ids.join(",");

  useEffect(() => {
    if (!key) return;
    const wanted = key.split(",");
    let cancelled = false;
    let inflight = false;

    const refresh = async () => {
      if (inflight || document.visibilityState !== "visible") return;
      inflight = true;
      try {
        const updates = await Promise.all(
          wanted.map(async (id): Promise<[string, KanbanRunInfo] | null> => {
            const have = known.current.get(id);
            const finished = have?.run && have.run.status !== "running";
            if (finished && have.commits) return null;
            try {
              const run = finished ? have.run : await client.run(id);
              let commits: RunCommit[] | null = null;
              if (run && run.status !== "running") {
                commits = runCommits((await client.events(id, { limit: 500 })).events);
              }
              return [id, { run, commits }];
            } catch {
              return null; // the backend blinked: keep what we had, try on the next tick
            }
          }),
        );
        if (cancelled) return;
        const changed = updates.filter((update): update is [string, KanbanRunInfo] => !!update);
        if (changed.length > 0) {
          setRuns((current) => {
            const next = new Map(current);
            for (const [id, info] of changed) next.set(id, info);
            return next;
          });
        }
      } finally {
        inflight = false;
      }
    };

    void refresh();
    const timer = setInterval(() => void refresh(), pollMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [key, client, pollMs]);

  return runs;
}
