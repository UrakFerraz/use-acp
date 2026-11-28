/**
 * The kanban's routes, as URL hashes, the same way the factory routes (lib/factory-route.ts):
 *
 *   #/kanban            the board
 *   #/kanban/<cardId>   ... with that card's sheet open
 */

export type KanbanRoute = { page: "board"; cardId: string | null };

const PREFIX = "#/kanban";

/** The route a hash names, or null when it isn't a kanban hash at all. */
export function parseKanbanHash(hash: string): KanbanRoute | null {
  if (hash !== PREFIX && !hash.startsWith(`${PREFIX}/`)) return null;
  const [cardId] = hash
    .slice(PREFIX.length)
    .split("/")
    .filter(Boolean)
    .map((part) => decodeURIComponent(part));
  return { page: "board", cardId: cardId ?? null };
}

export function kanbanHash(route: KanbanRoute): string {
  return route.cardId ? `${PREFIX}/${encodeURIComponent(route.cardId)}` : PREFIX;
}
