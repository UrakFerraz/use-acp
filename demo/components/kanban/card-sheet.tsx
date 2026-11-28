import {
  CalendarDays,
  ChevronDown,
  ExternalLink,
  FolderOpen,
  GitCommitHorizontal,
  Pencil,
  Play,
  RotateCcw,
  Trash2,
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
}) {
  const [activity, setActivity] = useState<KanbanActivity[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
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
