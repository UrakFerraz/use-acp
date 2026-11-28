import {
  closestCorners,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useMemo, useState } from "react";
import { groupByColumn, positionAt } from "@/lib/kanban/board";
import type { CardView } from "@/lib/kanban/progress";
import {
  type KanbanCard as Card,
  type KanbanColumn as Column,
  KANBAN_COLUMNS,
} from "../../../backend/src/kanban/contract.ts";
import { KanbanCardFace } from "./kanban-card";
import { KanbanColumn } from "./kanban-column";

type Items = Record<Column, string[]>;

const isColumn = (id: unknown): id is Column => KANBAN_COLUMNS.includes(id as Column);

function idsOf(groups: Record<Column, Card[]>): Items {
  return Object.fromEntries(
    KANBAN_COLUMNS.map((column) => [column, groups[column].map((card) => card.id)]),
  ) as Items;
}

function columnOf(items: Items, id: string): Column | undefined {
  if (isColumn(id)) return id;
  return KANBAN_COLUMNS.find((column) => items[column].includes(id));
}

/**
 * The four columns, with cards dragged within and across them. While a drag is going the board
 * keeps its own order of ids (so a card follows the pointer between columns); on drop it works out
 * the card's column and position from its new neighbours and hands that to `onMove`.
 */
export function KanbanBoard({
  cards,
  visible,
  viewFor,
  onOpen,
  onAdd,
  onMove,
  onDragging,
}: {
  /** Every card, for positions and counts */
  cards: Card[];
  /** The cards that pass the filters */
  visible: Card[];
  viewFor: (card: Card) => CardView;
  onOpen: (id: string) => void;
  onAdd: () => void;
  onMove: (id: string, column: Column, position: number) => void;
  onDragging: (dragging: boolean) => void;
}) {
  const sensors = useSensors(
    // a few pixels of travel before a drag starts, so a click still opens the card
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const totals = useMemo(() => groupByColumn(cards), [cards]);
  const shown = useMemo(() => groupByColumn(visible), [visible]);
  const byId = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards]);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [dragItems, setDragItems] = useState<Items | null>(null);
  const items = dragItems ?? idsOf(shown);

  const start = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
    setDragItems(idsOf(shown));
    onDragging(true);
  };

  const stop = () => {
    setActiveId(null);
    setDragItems(null);
    onDragging(false);
  };

  /** Crossing into another column moves the card's id there, next to whatever it is over */
  const over = (event: DragOverEvent) => {
    const overId = event.over?.id;
    if (overId === undefined || !dragItems) return;
    const id = String(event.active.id);
    const from = columnOf(dragItems, id);
    const to = columnOf(dragItems, String(overId));
    if (!from || !to || from === to) return;
    setDragItems((current) => {
      if (!current) return current;
      const target = current[to];
      const overIndex = target.indexOf(String(overId));
      const index = overIndex >= 0 ? overIndex : target.length;
      return {
        ...current,
        [from]: current[from].filter((other) => other !== id),
        [to]: [...target.slice(0, index), id, ...target.slice(index)],
      };
    });
  };

  const end = (event: DragEndEvent) => {
    const id = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    const card = byId.get(id);
    const current = dragItems;
    stop();
    if (!card || !current || !overId) return;

    const column = columnOf(current, id);
    if (!column) return;
    let order = current[column];
    // dropped on another card of the same column: take its place
    if (!isColumn(overId) && order.includes(overId)) {
      order = arrayMove(order, order.indexOf(id), order.indexOf(overId));
    }
    const index = order.indexOf(id);
    const neighbours = order
      .filter((other) => other !== id)
      .map((other) => byId.get(other))
      .filter((other): other is Card => !!other);
    const unchanged =
      column === card.column_id && shown[column].map((c) => c.id).join() === order.join();
    if (unchanged) return;
    onMove(id, column, positionAt(neighbours, index));
  };

  const active = activeId ? byId.get(activeId) : undefined;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={start}
      onDragOver={over}
      onDragEnd={end}
      onDragCancel={stop}
    >
      <div className="flex h-full min-h-0 gap-3 overflow-x-auto p-4">
        {KANBAN_COLUMNS.map((column) => (
          <KanbanColumn
            key={column}
            column={column}
            cards={items[column].map((id) => byId.get(id)).filter((card): card is Card => !!card)}
            total={totals[column].length}
            filtering={visible.length !== cards.length}
            viewFor={viewFor}
            onOpen={onOpen}
            onAdd={column === "backlog" ? onAdd : undefined}
          />
        ))}
      </div>
      <DragOverlay>
        {active ? (
          <KanbanCardFace
            card={active}
            view={viewFor(active)}
            className="w-72 rotate-2 shadow-lg sm:w-80"
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
