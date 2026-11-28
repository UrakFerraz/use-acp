import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CalendarDays, FolderOpen, Workflow } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  cardAdw,
  dueLabel,
  PRIORITY_TITLES,
  type RunBadge,
  type RunTone,
} from "@/lib/kanban/board";
import { cn } from "@/lib/utils";
import { displayFolder } from "@/lib/workspace-folder";
import type { KanbanCard as Card } from "../../../backend/src/kanban/contract.ts";
import { adwById } from "../../software-factory-acp/adw-catalog.ts";

const PRIORITY_CLASS: Record<Card["priority"], string> = {
  high: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300",
  medium: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  low: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
};

export const RUN_TONE_CLASS: Record<RunTone, string> = {
  neutral: "border-border bg-muted text-muted-foreground",
  busy: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  good: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  bad: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
};

export function PriorityBadge({ priority }: { priority: Card["priority"] }) {
  return (
    <Badge variant="outline" className={cn("font-medium", PRIORITY_CLASS[priority])}>
      {PRIORITY_TITLES[priority]}
    </Badge>
  );
}

export function RunStateBadge({ badge }: { badge: RunBadge }) {
  return (
    <Badge variant="outline" className={cn("gap-1.5", RUN_TONE_CLASS[badge.tone])}>
      {badge.tone === "busy" && (
        <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" aria-hidden />
      )}
      {badge.label}
    </Badge>
  );
}

/** The card's face: what the board, and the drag overlay, show */
export function KanbanCardFace({
  card,
  badge,
  className,
}: {
  card: Card;
  badge: RunBadge | null;
  className?: string;
}) {
  const due = dueLabel(card);
  const adw = cardAdw(card);
  return (
    <div
      className={cn(
        "space-y-2.5 rounded-lg border bg-card p-3 text-card-foreground shadow-xs",
        card.run_state === "failed" && "border-red-500/40",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <PriorityBadge priority={card.priority} />
        {badge && <RunStateBadge badge={badge} />}
      </div>
      <div className="space-y-1">
        <p className="text-sm leading-snug font-medium">{card.title}</p>
        {card.description && (
          <p className="line-clamp-2 text-xs text-muted-foreground">{card.description}</p>
        )}
      </div>
      {card.labels.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {card.labels.map((label) => (
            <Badge key={label} variant="secondary" className="px-1.5 py-0 text-[11px] font-normal">
              {label}
            </Badge>
          ))}
        </div>
      )}
      {card.run_state === "failed" && card.error && (
        <p className="line-clamp-2 text-xs text-red-700 dark:text-red-300">{card.error}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="inline-flex min-w-0 items-center gap-1" title={card.folder}>
          <FolderOpen className="size-3 shrink-0" aria-hidden />
          <span className="truncate font-mono">{displayFolder(card.folder, null, 28)}</span>
        </span>
        {adw && (
          <span
            className="inline-flex items-center gap-1"
            title={adw.source === "override" ? "ADW set on the card" : "ADW chosen for this run"}
          >
            <Workflow className="size-3" aria-hidden />
            {adwById(adw.id)?.name ?? adw.id}
          </span>
        )}
        {due && (
          <span
            className={cn(
              "inline-flex items-center gap-1",
              due.overdue && "text-red-700 dark:text-red-300",
            )}
          >
            <CalendarDays className="size-3" aria-hidden />
            {due.text}
          </span>
        )}
        {adw && <AgentStack agents={adwById(adw.id)?.requiredAgents ?? []} />}
      </div>
    </div>
  );
}

const AGENT_CLASS: Record<string, string> = {
  planner: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  builder: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  reviewer: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  documenter: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  scout: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

/** The roles the card's ADW staffs, as overlapping initials (the template's assignee avatars) */
export function AgentStack({ agents }: { agents: string[] }) {
  if (agents.length === 0) return null;
  return (
    <span className="ml-auto flex -space-x-1.5" title={agents.join(", ")}>
      {agents.map((agent) => (
        <span
          key={agent}
          className={cn(
            "inline-flex size-5 items-center justify-center rounded-full text-[10px] font-semibold uppercase ring-2 ring-card",
            AGENT_CLASS[agent] ?? "bg-muted text-muted-foreground",
          )}
        >
          {agent.charAt(0)}
          <span className="sr-only">{agent}</span>
        </span>
      ))}
    </span>
  );
}

/** A card on the board: sortable within and across columns, a click opens its sheet */
export function KanbanCard({
  card,
  badge,
  onOpen,
}: {
  card: Card;
  badge: RunBadge | null;
  onOpen: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: "card", column: card.column_id },
  });
  return (
    <button
      type="button"
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "block w-full cursor-grab touch-none rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing",
        isDragging && "opacity-40",
      )}
      onClick={() => onOpen(card.id)}
      {...attributes}
      {...listeners}
    >
      <KanbanCardFace
        card={card}
        badge={badge}
        className="transition-colors hover:border-ring/50"
      />
    </button>
  );
}
