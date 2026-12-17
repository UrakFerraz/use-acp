import { ArrowLeft, SquareKanban, WifiOff } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useKanbanBoard } from "@/hooks/use-kanban-board";
import { useKanbanRuns } from "@/hooks/use-kanban-runs";
import {
  COLUMN_TITLES,
  foldersOf,
  groupByColumn,
  type KanbanFilters,
  matchesFilters,
  NO_FILTERS,
  positionAt,
  runBadge,
} from "@/lib/kanban/board";
import { type CardView, runProgress } from "@/lib/kanban/progress";
import type { KanbanRoute } from "@/lib/kanban/route";
import type {
  KanbanAdwId,
  KanbanCard,
  KanbanColumn,
} from "../../../backend/src/kanban/contract.ts";
import { CardDialog, type CardFields } from "./card-dialog";
import { CardSheet } from "./card-sheet";
import { KanbanBoard } from "./kanban-board";
import { KanbanToolbar } from "./kanban-toolbar";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The kanban (demo/KANBAN-PLAN.md): tasks in Backlog, In Progress, Review and Done, stored by
 * the backend. Moving a card to In Progress asks the kanban worker to pick an ADW and run the
 * Software Factory on it; the board polls, so the worker's progress shows up on its own. The open
 * card is the URL hash (#/kanban/<id>).
 */
export function KanbanView({
  route,
  onNavigate,
  onBackToChat,
}: {
  route: KanbanRoute;
  onNavigate: (route: KanbanRoute) => void;
  onBackToChat: () => void;
}) {
  const board = useKanbanBoard();
  const [filters, setFilters] = useState<KanbanFilters>(NO_FILTERS);
  const [dialog, setDialog] = useState<{ card: KanbanCard | null } | null>(null);

  const visible = useMemo(
    () => board.cards.filter((card) => matchesFilters(card, filters)),
    [board.cards, filters],
  );
  const folders = useMemo(() => foldersOf(board.cards), [board.cards]);
  const runs = useKanbanRuns(board.cards);
  const viewFor = useCallback(
    (card: KanbanCard): CardView => {
      const info = card.adw_run_id ? runs.get(card.adw_run_id) : undefined;
      return {
        badge: runBadge(card, board.cards),
        progress: info?.run ? runProgress(info.run) : null,
        commits: info?.commits ?? null,
      };
    },
    [board.cards, runs],
  );
  const open = route.cardId ? (board.cards.find((card) => card.id === route.cardId) ?? null) : null;

  const openCard = (id: string) => onNavigate({ page: "board", cardId: id });
  const closeCard = () => onNavigate({ page: "board", cardId: null });

  const move = (id: string, column: KanbanColumn, position: number) => {
    board.move(id, column, position).catch((error) => {
      toast.error(`Couldn't move the card to ${COLUMN_TITLES[column]}`, {
        description: message(error),
      });
    });
  };

  const save = async (fields: CardFields) => {
    const editing = dialog?.card;
    if (editing) {
      await board.update(editing.id, fields);
    } else {
      const card = await board.create(fields);
      toast.success("Task created", { description: card.title });
    }
  };

  const retry = async (card: KanbanCard, adw?: KanbanAdwId) => {
    try {
      await board.retry(card.id, adw);
    } catch (error) {
      toast.error("Couldn't retry", { description: message(error) });
    }
  };

  const release = async (card: KanbanCard) => {
    try {
      await board.release(card.id);
      toast.success("Publishing", { description: `${card.branch} goes to production` });
    } catch (error) {
      toast.error("Couldn't publish", { description: message(error) });
    }
  };

  const revert = async (card: KanbanCard) => {
    try {
      await board.revert(card.id);
      toast.success("Reverting", {
        description: `${card.release_sha?.slice(0, 7)} comes out of production`,
      });
    } catch (error) {
      toast.error("Couldn't revert", { description: message(error) });
    }
  };

  // Back to the end of In Progress: the move asks for a fresh run, as a drag there would
  const rerun = async (card: KanbanCard) => {
    const column = groupByColumn(board.cards).in_progress.filter((c) => c.id !== card.id);
    try {
      await board.move(card.id, "in_progress", positionAt(column, column.length));
    } catch (error) {
      toast.error("Couldn't run it again", { description: message(error) });
    }
  };

  const remove = async (card: KanbanCard) => {
    try {
      await board.remove(card.id);
      closeCard();
    } catch (error) {
      toast.error("Couldn't delete the task", { description: message(error) });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
        <Button variant="ghost" size="sm" onClick={onBackToChat}>
          <ArrowLeft />
          Chat
        </Button>
        <SquareKanban className="size-4 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-semibold">Kanban</h2>
        <span className="hidden text-xs text-muted-foreground md:inline">
          Drag a task to In Progress to start the Software Factory on it
        </span>
        {board.status === "offline" && (
          <Badge variant="outline" className="ml-auto gap-1.5 text-muted-foreground">
            <WifiOff className="size-3" />
            Backend unreachable
          </Badge>
        )}
      </div>

      <KanbanToolbar
        filters={filters}
        folders={folders}
        onFiltersChange={setFilters}
        onAdd={() => setDialog({ card: null })}
      />

      <div className="min-h-0 flex-1">
        {board.status === "loading" ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            Loading the board
          </div>
        ) : (
          <KanbanBoard
            cards={board.cards}
            visible={visible}
            viewFor={viewFor}
            onOpen={openCard}
            onAdd={() => setDialog({ card: null })}
            onMove={move}
            onDragging={board.setHold}
          />
        )}
      </div>

      <CardDialog
        open={!!dialog}
        card={dialog?.card ?? null}
        onOpenChange={(next) => !next && setDialog(null)}
        onSubmit={save}
      />
      <CardSheet
        card={open}
        view={open ? viewFor(open) : null}
        onClose={closeCard}
        onEdit={(card) => setDialog({ card })}
        onRetry={retry}
        onDelete={remove}
        onRerun={rerun}
        onRelease={release}
        onRevert={revert}
      />
    </div>
  );
}
