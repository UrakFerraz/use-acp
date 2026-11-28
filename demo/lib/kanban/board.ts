import {
  FOLDER_HOLDING_STATES,
  KANBAN_COLUMNS,
  type KanbanCard,
  type KanbanColumn,
  type KanbanPriority,
  type RunState,
} from "../../../backend/src/kanban/contract.ts";

/**
 * Pure helpers behind the kanban board: grouping and ordering, the position a dropped card takes,
 * filters, and what each run state looks like. Nothing here touches React or the network.
 */

export const COLUMN_TITLES: Record<KanbanColumn, string> = {
  backlog: "Backlog",
  in_progress: "In Progress",
  review: "Review",
  done: "Done",
};

export const PRIORITY_TITLES: Record<KanbanPriority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

const byPosition = (a: KanbanCard, b: KanbanCard) =>
  a.position - b.position || a.created_at.localeCompare(b.created_at);

/** Every column, in board order, with its cards in position order */
export function groupByColumn(cards: KanbanCard[]): Record<KanbanColumn, KanbanCard[]> {
  const groups = Object.fromEntries(
    KANBAN_COLUMNS.map((column) => [column, []]),
  ) as unknown as Record<KanbanColumn, KanbanCard[]>;
  for (const card of cards) groups[card.column_id].push(card);
  for (const column of KANBAN_COLUMNS) groups[column].sort(byPosition);
  return groups;
}

/**
 * The position a card takes when dropped at `index` of `column` (the column's cards in order,
 * without the card itself): the midpoint of its neighbours, or one past the end it lands at.
 */
export function positionAt(column: KanbanCard[], index: number): number {
  const before = column[index - 1]?.position;
  const after = column[index]?.position;
  if (before === undefined && after === undefined) return 1;
  if (before === undefined) return (after as number) - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}

/** The board with one card moved: what the screen shows before the backend answers */
export function applyMove(
  cards: KanbanCard[],
  id: string,
  column: KanbanColumn,
  position: number,
): KanbanCard[] {
  return cards.map((card) => (card.id === id ? { ...card, column_id: column, position } : card));
}

export interface KanbanFilters {
  search: string;
  priority: KanbanPriority | "all";
  /** "active": waiting for or doing a run; "attention": failed or cancelled */
  run: "all" | "active" | "attention";
  folder: string | "all";
}

export const NO_FILTERS: KanbanFilters = { search: "", priority: "all", run: "all", folder: "all" };

const ACTIVE: readonly RunState[] = ["pending", "queued", "choosing", "running", "cancelling"];

export function matchesFilters(card: KanbanCard, filters: KanbanFilters): boolean {
  if (filters.priority !== "all" && card.priority !== filters.priority) return false;
  if (filters.folder !== "all" && card.folder !== filters.folder) return false;
  if (filters.run === "active" && !ACTIVE.includes(card.run_state)) return false;
  if (
    filters.run === "attention" &&
    card.run_state !== "failed" &&
    card.run_state !== "cancelled"
  ) {
    return false;
  }
  const query = filters.search.trim().toLowerCase();
  if (!query) return true;
  return [card.title, card.description, ...card.labels].some((text) =>
    text.toLowerCase().includes(query),
  );
}

export function isFiltering(filters: KanbanFilters): boolean {
  return (
    filters.search.trim() !== "" ||
    filters.priority !== "all" ||
    filters.run !== "all" ||
    filters.folder !== "all"
  );
}

/** Every folder a card uses, sorted, for the folder filter */
export function foldersOf(cards: KanbanCard[]): string[] {
  return [...new Set(cards.map((card) => card.folder))].sort();
}

export type RunTone = "neutral" | "busy" | "good" | "bad";

export interface RunBadge {
  label: string;
  tone: RunTone;
}

/**
 * What a card's run state reads as, or null when there is nothing to say (an idle card). A
 * pending card whose folder another card holds is shown as queued: it is waiting its turn.
 */
export function runBadge(card: KanbanCard, all: KanbanCard[]): RunBadge | null {
  switch (card.run_state) {
    case "idle":
      return null;
    case "pending": {
      const held = all.some(
        (other) =>
          other.id !== card.id &&
          other.folder === card.folder &&
          FOLDER_HOLDING_STATES.includes(other.run_state),
      );
      return held
        ? { label: "Queued: folder busy", tone: "neutral" }
        : { label: "Waiting for worker", tone: "neutral" };
    }
    case "queued":
      return { label: "Queued: folder busy", tone: "neutral" };
    case "choosing":
      return { label: "Choosing ADW", tone: "busy" };
    case "running":
      return { label: "Running", tone: "busy" };
    case "cancelling":
      return { label: "Cancelling", tone: "busy" };
    case "succeeded":
      return { label: "Succeeded", tone: "good" };
    case "failed":
      return { label: "Failed", tone: "bad" };
    case "cancelled":
      return { label: "Cancelled", tone: "neutral" };
  }
}

/** The ADW a card runs or will run, and whether the card picked it or the chooser did */
export function cardAdw(card: KanbanCard): { id: string; source: "override" | "chosen" } | null {
  if (card.chosen_adw) return { id: card.chosen_adw, source: "chosen" };
  if (card.adw_override) return { id: card.adw_override, source: "override" };
  return null;
}

/** A YYYY-MM-DD due date as "Dec 21", and whether it has passed (on a card not yet done) */
export function dueLabel(
  card: KanbanCard,
  today: Date = new Date(),
): { text: string; overdue: boolean } | null {
  if (!card.due_date) return null;
  const [year, month, day] = card.due_date.split("-").map(Number);
  if (!year || !month || !day) return null;
  const due = new Date(year, month - 1, day);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return {
    text: due.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    overdue: card.column_id !== "done" && due < startOfToday,
  };
}

/** Labels typed as "ui, backend,  api" */
export function parseLabels(text: string): string[] {
  return [
    ...new Set(
      text
        .split(",")
        .map((label) => label.trim())
        .filter(Boolean),
    ),
  ].slice(0, 20);
}
