import {
  CalendarDays,
  ChevronDown,
  ExternalLink,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Pencil,
  Play,
  Rocket,
  RotateCcw,
  Trash2,
  Undo2,
  Workflow,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { factoryHash } from "@/lib/factory-route";
import { getKanbanClient } from "@/lib/kanban/api";
import { COLUMN_TITLES, dueLabel } from "@/lib/kanban/board";
import type { CardView } from "@/lib/kanban/progress";
import type {
  KanbanActivity,
  KanbanAdwId,
  KanbanCard,
} from "../../../backend/src/kanban/contract.ts";
import { ADWS, adwById, CONFIG_PRESETS } from "../../software-factory-acp/adw-catalog.ts";
import { PriorityBadge, RunProgressBar, RunStateBadge } from "./kanban-card";

const HELD = ["choosing", "running", "cancelling"];
const ACTIVE = ["pending", "queued", "choosing", "running", "cancelling"];

/** The card's work is what production runs now */
const live = (card: KanbanCard) => !!card.release_sha && !card.reverted_at;

/** "Approve and publish": a card in Review whose run pushed a launchpad branch */
export const canRelease = (card: KanbanCard) =>
  card.column_id === "review" && !!card.branch && !live(card) && !ACTIVE.includes(card.run_state);

/** "Revert": a card whose release is live */
export const canRevert = (card: KanbanCard) => live(card) && !ACTIVE.includes(card.run_state);

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
      <div className="text-sm">{children}</div>
    </div>
  );
}

/**
 * One card's detail, routed by #/kanban/<id>: its fields, its run, and its activity timeline
 * (refetched whenever the card changes), with edit, retry and delete.
 */
export function CardSheet({
  card,
  view,
  onClose,
  onEdit,
  onRetry,
  onDelete,
  onRerun,
  onRelease,
  onRevert,
}: {
  card: KanbanCard | null;
  view: CardView | null;
  onClose: () => void;
  onEdit: (card: KanbanCard) => void;
  /** With an ADW: retry with it, and keep it as the card's override */
  onRetry: (card: KanbanCard, adw?: KanbanAdwId) => Promise<void>;
  onDelete: (card: KanbanCard) => Promise<void>;
  /** Review or Done: run the card again (back to In Progress, a fresh run) */
  onRerun: (card: KanbanCard) => Promise<void>;
  /** "Approve and publish": lp_release for the card's branch */
  onRelease: (card: KanbanCard) => Promise<void>;
  /** "Revert": lp_revert for the card's live release */
  onRevert: (card: KanbanCard) => Promise<void>;
}) {
  const [activity, setActivity] = useState<KanbanActivity[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"release" | "revert" | null>(null);
  // Every change to the card may have logged a line, so the timeline refetches per version
  const version = card ? `${card.id}@${card.updated_at}` : null;

  useEffect(() => {
    const cardId = version?.split("@")[0];
    if (!cardId) {
      setActivity([]);
      return;
    }
    const controller = new AbortController();
    getKanbanClient()
      .activity(cardId, controller.signal)
      .then(setActivity)
      .catch(() => {});
    return () => controller.abort();
  }, [version]);

  const due = card ? dueLabel(card) : null;
  const adwId = card?.chosen_adw ?? card?.adw_override ?? null;
  const adw = adwId ? adwById(adwId) : undefined;
  const roster = CONFIG_PRESETS.find((preset) => preset.id === card?.config_id);

  return (
    <Sheet open={!!card} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-md">
        {card && (
          <>
            <SheetHeader className="border-b">
              <div className="flex flex-wrap items-center gap-1.5 pr-8">
                <Badge variant="outline">{COLUMN_TITLES[card.column_id]}</Badge>
                <PriorityBadge priority={card.priority} />
                {view?.badge && <RunStateBadge badge={view.badge} />}
              </div>
              <SheetTitle className="text-base leading-snug">{card.title}</SheetTitle>
              <SheetDescription className="sr-only">Task details and activity</SheetDescription>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" variant="outline" onClick={() => onEdit(card)}>
                  <Pencil />
                  Edit
                </Button>
                {(card.run_state === "failed" || card.run_state === "cancelled") && (
                  <div className="flex">
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-r-none"
                      onClick={() => void onRetry(card)}
                    >
                      <RotateCcw />
                      Retry
                    </Button>
                    {/* Pick ADW: retry with an ADW of your choosing, kept as the card's override */}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-l-none border-l-0 px-2"
                          aria-label="Retry with another ADW"
                        >
                          <ChevronDown />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-64">
                        <DropdownMenuLabel>Retry with ADW</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        {ADWS.map((option) => (
                          <DropdownMenuItem
                            key={option.id}
                            onSelect={() => void onRetry(card, option.id)}
                            className="flex-col items-start gap-0"
                          >
                            <span>
                              {option.name}
                              {option.id === adwId && (
                                <span className="text-muted-foreground"> · last used</span>
                              )}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {option.description}
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}
                {card.adw_run_id && (
                  <Button size="sm" variant="outline" asChild>
                    <a href={factoryHash({ page: "run", adwId: card.adw_run_id, phaseId: null })}>
                      <ExternalLink />
                      Open run
                    </a>
                  </Button>
                )}
                {canRelease(card) && (
                  <Button size="sm" onClick={() => setConfirmAction("release")}>
                    <Rocket />
                    Approve and publish
                  </Button>
                )}
                {canRevert(card) && (
                  <Button size="sm" variant="outline" onClick={() => setConfirmAction("revert")}>
                    <Undo2 />
                    Revert
                  </Button>
                )}
                {(card.column_id === "review" || card.column_id === "done") && (
                  <Button size="sm" variant="outline" onClick={() => void onRerun(card)}>
                    <Play />
                    Run again
                  </Button>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  className="ml-auto size-8 text-destructive hover:text-destructive"
                  disabled={HELD.includes(card.run_state)}
                  title={HELD.includes(card.run_state) ? "Cancel the run first" : "Delete"}
                  aria-label="Delete"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 />
                </Button>
              </div>
            </SheetHeader>

            <div className="space-y-5 p-4">
              {card.run_state === "failed" && card.error && (
                <p className="rounded-md border border-red-500/40 bg-red-500/10 p-2 text-sm text-red-700 dark:text-red-300">
                  {card.error}
                </p>
              )}
              <Field label="Description">
                {card.description ? (
                  <p className="whitespace-pre-wrap">{card.description}</p>
                ) : (
                  <span className="text-muted-foreground">None</span>
                )}
              </Field>
              <Field label="Folder">
                <span className="inline-flex items-start gap-1.5 font-mono text-xs break-all">
                  <FolderOpen className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {card.folder}
                </span>
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="ADW">
                  <span className="inline-flex items-center gap-1.5">
                    <Workflow className="size-3.5 text-muted-foreground" aria-hidden />
                    {adw?.name ?? "Agent chooses"}
                  </span>
                  {card.chosen_adw && card.choice_reason && (
                    <p className="mt-1 text-xs text-muted-foreground">{card.choice_reason}</p>
                  )}
                  {!card.chosen_adw && card.adw_override && (
                    <p className="mt-1 text-xs text-muted-foreground">Set on the card</p>
                  )}
                </Field>
                <Field label="Roster">{roster?.name ?? card.config_id}</Field>
                {due && (
                  <Field label="Due">
                    <span className="inline-flex items-center gap-1.5">
                      <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden />
                      <span className={due.overdue ? "text-red-700 dark:text-red-300" : undefined}>
                        {due.text}
                      </span>
                    </span>
                  </Field>
                )}
                {card.labels.length > 0 && (
                  <Field label="Labels">
                    <div className="flex flex-wrap gap-1">
                      {card.labels.map((label) => (
                        <Badge key={label} variant="secondary" className="font-normal">
                          {label}
                        </Badge>
                      ))}
                    </div>
                  </Field>
                )}
              </div>

              {(card.branch || card.release_sha) && (
                <Field label="Production">
                  <div className="space-y-1.5 text-sm">
                    {card.branch && (
                      <p className="inline-flex items-center gap-1.5 font-mono text-xs">
                        <GitBranch className="size-3.5 text-muted-foreground" aria-hidden />
                        {card.branch}
                      </p>
                    )}
                    {live(card) && card.release_url && (
                      <p>
                        <Badge
                          variant="outline"
                          className="mr-1.5 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        >
                          Live
                        </Badge>
                        <span className="font-mono text-xs">{card.release_sha?.slice(0, 7)}</span>{" "}
                        at{" "}
                        <a
                          href={card.release_url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-2"
                        >
                          {card.release_url.replace(/^https?:\/\//, "")}
                        </a>
                      </p>
                    )}
                    {card.release_sha && card.reverted_at && (
                      <p className="text-muted-foreground">
                        Release{" "}
                        <span className="font-mono text-xs">{card.release_sha.slice(0, 7)}</span>{" "}
                        reverted; production is back at{" "}
                        <span className="font-mono text-xs">{card.release_from?.slice(0, 7)}</span>.
                      </p>
                    )}
                    {!card.release_sha && card.branch && (
                      <p className="text-xs text-muted-foreground">
                        Waiting for approval: “Approve and publish” puts this branch in production.
                      </p>
                    )}
                  </div>
                </Field>
              )}

              {(view?.progress || (view?.commits && view.commits.length > 0)) && (
                <Field label="Run">
                  <div className="space-y-2">
                    {view?.progress && <RunProgressBar progress={view.progress} />}
                    {view?.commits && view.commits.length > 0 && (
                      <ul className="space-y-1">
                        {view.commits.map((commit) => (
                          <li key={commit.sha} className="flex items-start gap-1.5 text-xs">
                            <GitCommitHorizontal
                              className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                            <span className="font-mono">{commit.sha}</span>
                            <span className="text-muted-foreground">{commit.message}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {view?.commits && view.commits.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        {adw &&
                        !adw.plannedPhases.some(
                          (phase) => phase.owner === "git" && phase.name.startsWith("commit"),
                        )
                          ? `${adw.name} doesn't commit: its changes are left uncommitted in the folder.`
                          : "No commits from this run."}
                      </p>
                    )}
                  </div>
                </Field>
              )}

              <Field label="Activity">
                {activity.length === 0 ? (
                  <span className="text-muted-foreground">Nothing yet</span>
                ) : (
                  <ol className="space-y-2 border-l pl-3">
                    {activity.map((line) => (
                      <li key={line.id} className="relative">
                        <span
                          className="absolute top-1.5 -left-[16.5px] size-2 rounded-full border bg-background"
                          aria-hidden
                        />
                        <p className="text-sm">{line.text}</p>
                        <time className="text-xs text-muted-foreground" dateTime={line.at}>
                          {new Date(line.at).toLocaleString(undefined, {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </time>
                      </li>
                    ))}
                  </ol>
                )}
              </Field>
            </div>

            <AlertDialog
              open={confirmAction !== null}
              onOpenChange={(open) => !open && setConfirmAction(null)}
            >
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {confirmAction === "revert" ? "Revert this release?" : "Publish to production?"}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {confirmAction === "revert"
                      ? `Production goes back to ${card.release_from?.slice(0, 7)}, what ran before ${card.release_sha?.slice(0, 7)}. The branch is kept, to publish again later.`
                      : `${card.branch} is rebased onto production, built, deployed and checked from the internet and in a browser. A failed check rolls it back.`}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => {
                      const action = confirmAction;
                      setConfirmAction(null);
                      void (action === "revert" ? onRevert(card) : onRelease(card));
                    }}
                  >
                    {confirmAction === "revert" ? "Revert" : "Approve and publish"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete this task?</AlertDialogTitle>
                  <AlertDialogDescription>
                    “{card.title}” and its activity go away. Factory runs it made stay in the
                    Software Factory.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-white hover:bg-destructive/90"
                    onClick={() => void onDelete(card)}
                  >
                    Delete
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
