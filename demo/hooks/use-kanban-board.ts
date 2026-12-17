import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CreateCardBody,
  KanbanAdwId,
  KanbanCard,
  KanbanColumn,
  UpdateCardBody,
} from "../../backend/src/kanban/contract.ts";
import { getKanbanClient, type KanbanClient } from "../lib/kanban/api.js";
import { applyMove } from "../lib/kanban/board.js";

export type KanbanBoardStatus = "loading" | "ok" | "offline";

export interface KanbanBoard {
  status: KanbanBoardStatus;
  cards: KanbanCard[];
  create: (body: CreateCardBody) => Promise<KanbanCard>;
  update: (id: string, body: UpdateCardBody) => Promise<KanbanCard>;
  remove: (id: string) => Promise<void>;
  /** Shows the move at once and rolls it back if the backend refuses (the error still throws) */
  move: (id: string, column: KanbanColumn, position: number) => Promise<KanbanCard>;
  retry: (id: string, adwOverride?: KanbanAdwId) => Promise<KanbanCard>;
  /** "Approve and publish": the card's launchpad branch to production */
  release: (id: string) => Promise<KanbanCard>;
  /** "Revert": undo the card's release */
  revert: (id: string) => Promise<KanbanCard>;
  /** While true (a drag in progress), polls don't replace the cards under the pointer */
  setHold: (hold: boolean) => void;
  refresh: () => void;
}

export interface UseKanbanBoardOptions {
  pollMs?: number;
  client?: KanbanClient;
}

/**
 * The board's cards from /api/kanban, polled every `pollMs` while the page is visible (the
 * worker changes cards behind the screen's back). A poll that lands while a write is in flight,
 * or while a drag holds the board, is dropped: it could show the card where it was before.
 */
export function useKanbanBoard(options: UseKanbanBoardOptions = {}): KanbanBoard {
  const { pollMs = 2000, client = getKanbanClient() } = options;
  const [status, setStatus] = useState<KanbanBoardStatus>("loading");
  const [cards, setCards] = useState<KanbanCard[]>([]);
  const writes = useRef(0);
  const hold = useRef(false);
  // Bumped by every write: a poll started before it may carry the old card
  const version = useRef(0);

  const refresh = useCallback(async () => {
    const started = version.current;
    try {
      const next = await client.cards();
      if (writes.current > 0 || hold.current || version.current !== started) return;
      setCards(next);
      setStatus("ok");
    } catch {
      setStatus("offline");
    }
  }, [client]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, pollMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, pollMs]);

  /** Runs one write, putting its answer in place of the card it changed */
  const write = useCallback(
    async <T>(action: () => Promise<T>, apply: (result: T) => void): Promise<T> => {
      writes.current += 1;
      version.current += 1;
      try {
        const result = await action();
        apply(result);
        return result;
      } finally {
        writes.current -= 1;
        version.current += 1;
      }
    },
    [],
  );

  const put = useCallback((card: KanbanCard) => {
    setCards((current) =>
      current.some((c) => c.id === card.id)
        ? current.map((c) => (c.id === card.id ? card : c))
        : [...current, card],
    );
  }, []);

  const create = useCallback(
    (body: CreateCardBody) => write(() => client.create(body), put),
    [client, write, put],
  );
  const update = useCallback(
    (id: string, body: UpdateCardBody) => write(() => client.update(id, body), put),
    [client, write, put],
  );
  const retry = useCallback(
    (id: string, adwOverride?: KanbanAdwId) => write(() => client.retry(id, adwOverride), put),
    [client, write, put],
  );
  const release = useCallback(
    (id: string) => write(() => client.release(id), put),
    [client, write, put],
  );
  const revert = useCallback(
    (id: string) => write(() => client.revert(id), put),
    [client, write, put],
  );
  const remove = useCallback(
    (id: string) =>
      write(
        () => client.remove(id),
        () => setCards((current) => current.filter((c) => c.id !== id)),
      ),
    [client, write],
  );

  const move = useCallback(
    async (id: string, column: KanbanColumn, position: number) => {
      let before: KanbanCard | undefined;
      setCards((current) => {
        before = current.find((c) => c.id === id);
        return applyMove(current, id, column, position);
      });
      try {
        return await write(() => client.move(id, { column_id: column, position }), put);
      } catch (error) {
        const previous = before;
        if (previous) put(previous);
        throw error;
      }
    },
    [client, write, put],
  );

  const setHold = useCallback(
    (next: boolean) => {
      hold.current = next;
      if (!next) void refresh();
    },
    [refresh],
  );

  return {
    status,
    cards,
    create,
    update,
    remove,
    move,
    retry,
    release,
    revert,
    setHold,
    refresh: () => void refresh(),
  };
}
