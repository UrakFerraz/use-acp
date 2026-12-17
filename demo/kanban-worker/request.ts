import type { KanbanAdwId, KanbanCard } from "../../backend/src/kanban/contract.ts";

/** The ADWs that, in the launchpad, work on a branch of their own and push it for review */
export const BRANCH_ADWS: readonly KanbanAdwId[] = [
  "ds_component",
  "ds_landing",
  "lp_change",
  "lp_deps",
];

/** The launchpad branch a card's work goes on: aos/card-<first 8 of its id> */
export function cardBranch(card: Pick<KanbanCard, "id" | "branch">): string {
  return card.branch ?? `aos/card-${card.id.replace(/-/g, "").slice(0, 8)}`;
}

/**
 * What the worker sends the factory for a card: the ADW as a slash command, the card's roster as
 * --config (so the factory session's own default never decides it), then the request -- the title,
 * and the description under it.
 *
 * An ADW that may push a branch gets the card's as --branch (outside the launchpad the factory
 * ignores it); lp_release is told the card's branch, lp_revert the release to undo.
 *
 * The factory reads a one-line request that names a file in the folder as that file's contents
 * (resolvePrompt), so a title-only request gets the folder-independent "Task:" prefix.
 */
export function factoryRequest(
  card: Pick<
    KanbanCard,
    "id" | "title" | "description" | "config_id" | "branch" | "release_sha" | "release_base"
  >,
  adw: KanbanAdwId,
): string {
  const title = card.title.trim();
  const description = card.description.trim();
  let body = description ? `${title}\n\n${description}` : `Task: ${title}`;
  if (adw === "lp_release") body = `Release ${cardBranch(card)}\n\n${body}`;
  if (adw === "lp_revert") {
    body = `Revert ${card.release_sha ?? "(no release)"} back to ${card.release_base ?? "(no base)"}\n\n${body}`;
  }
  const branch = BRANCH_ADWS.includes(adw) ? ` --branch ${cardBranch(card)}` : "";
  return `/${adw} --config ${card.config_id}${branch} ${body}`;
}

/** The ADW a claimed card runs without the chooser: this run's (a release, a revert), or its override */
export function adwForCard(card: Pick<KanbanCard, "adw_override" | "run_adw">): KanbanAdwId | null {
  return card.run_adw ?? card.adw_override;
}

/** The factory refuses a second run in a folder with this message (index.ts, WorkspaceLock) */
export function isWorkspaceBusy(message: string): boolean {
  return /workspace busy/i.test(message);
}
