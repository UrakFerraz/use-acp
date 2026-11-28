import type { KanbanAdwId, KanbanCard } from "../../backend/src/kanban/contract.ts";

/**
 * What the worker sends the factory for a card: the ADW as a slash command, the card's roster as
 * --config (so the factory session's own default never decides it), then the request -- the title,
 * and the description under it.
 *
 * The factory reads a one-line request that names a file in the folder as that file's contents
 * (resolvePrompt), so a title-only request gets the folder-independent "Task:" prefix.
 */
export function factoryRequest(
  card: Pick<KanbanCard, "title" | "description" | "config_id">,
  adw: KanbanAdwId,
): string {
  const title = card.title.trim();
  const description = card.description.trim();
  const body = description ? `${title}\n\n${description}` : `Task: ${title}`;
  return `/${adw} --config ${card.config_id} ${body}`;
}

/** The ADW a claimed card runs before the chooser exists: its override, or none */
export function adwForCard(card: Pick<KanbanCard, "adw_override">): KanbanAdwId | null {
  return card.adw_override;
}

/** The factory refuses a second run in a folder with this message (index.ts, WorkspaceLock) */
export function isWorkspaceBusy(message: string): boolean {
  return /workspace busy/i.test(message);
}
