import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { COLUMN_TITLES } from "@/lib/kanban/board";
import type { CardView } from "@/lib/kanban/progress";
import { cn } from "@/lib/utils";
import type {
  KanbanCard as Card,
  KanbanColumn as Column,
} from "../../../backend/src/kanban/contract.ts";
import { KanbanCard } from "./kanban-card";

const COLUMN_HINTS: Record<Column, string> = {
  backlog: "New tasks land here. Drag one to In Progress to start the factory.",
  in_progress: "An agent picks an ADW and the factory works on it.",
  review: "Runs that succeeded wait here for you to check them.",
  done: "Checked and finished.",
};

export function KanbanColumn({
  column,
  cards,
  total,
  filtering,
  viewFor,
  onOpen,
  onAdd,
}: {
  column: Column;
  /** The cards to show, in order (after filters) */
  cards: Card[];
  /** How many cards the column holds before filters */
  total: number;
  /** Filters are on: the count reads "shown/total" */
  filtering: boolean;
  viewFor: (card: Card) => CardView;
  onOpen: (id: string) => void;
  onAdd?: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column, data: { type: "column", column } });
  return (
    <section
      aria-label={COLUMN_TITLES[column]}
      className="flex w-72 shrink-0 flex-col rounded-xl border bg-muted/40 sm:w-80"
    >
      <header className="flex items-center gap-2 px-3 pt-3 pb-2">
        <h3 className="text-sm font-semibold">{COLUMN_TITLES[column]}</h3>
        <Badge variant="secondary" className="h-5 min-w-5 justify-center px-1.5 tabular-nums">
          {filtering ? `${cards.length}/${total}` : cards.length}
        </Badge>
        {onAdd && (
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto size-7"
            onClick={onAdd}
            aria-label={`Add a task to ${COLUMN_TITLES[column]}`}
          >
            <Plus className="size-4" />
          </Button>
        )}
      </header>
      <SortableContext items={cards.map((card) => card.id)} strategy={verticalListSortingStrategy}>
        <div
          ref={setNodeRef}
          className={cn(
            "flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto rounded-b-xl px-2 pb-2 transition-colors",
            isOver && "bg-accent/40",
          )}
        >
          {cards.map((card) => (
            <KanbanCard key={card.id} card={card} view={viewFor(card)} onOpen={onOpen} />
          ))}
          {cards.length === 0 && (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground">
              {total > 0 ? "No cards match the filters." : COLUMN_HINTS[column]}
            </p>
          )}
        </div>
      </SortableContext>
    </section>
  );
}
