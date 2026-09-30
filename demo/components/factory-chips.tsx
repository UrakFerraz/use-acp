import {
  BookOpen,
  Bot,
  Check,
  Circle,
  CircleDollarSign,
  Coins,
  FlaskConical,
  GitCommitHorizontal,
  Loader2,
  type LucideIcon,
  PenLine,
  Timer,
  UserRound,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fmtCost, fmtDuration, fmtTokens } from "@/lib/factory-format";
import type { OwnerIcon as OwnerIconKind } from "@/lib/factory-palette";
import { cn } from "@/lib/utils";
import type { FactoryPhaseStatus, FactoryRunStatus } from "../../backend/src/contract.ts";

type AnyStatus = FactoryRunStatus | FactoryPhaseStatus;

const STATUS: Record<
  AnyStatus,
  { label: string; icon: LucideIcon; variant: "success" | "warning" | "destructive" | "outline" }
> = {
  success: { label: "success", icon: Check, variant: "success" },
  running: { label: "running", icon: Loader2, variant: "warning" },
  fail: { label: "failed", icon: X, variant: "destructive" },
  cancelled: { label: "cancelled", icon: X, variant: "destructive" },
  queued: { label: "queued", icon: Circle, variant: "outline" },
};

/** A run's or phase's status: icon + word, never color alone. */
export function StatusChip({ status, className }: { status: AnyStatus; className?: string }) {
  const { label, icon: Icon, variant } = STATUS[status];
  return (
    <Badge variant={variant} className={cn("gap-1", className)}>
      <Icon className={cn("size-3", status === "running" && "animate-spin")} aria-hidden />
      {label}
    </Badge>
  );
}

/** The small status glyph a waterfall row and a phase dot use. */
export function StatusGlyph({ status, className }: { status: AnyStatus; className?: string }) {
  const { label, icon: Icon } = STATUS[status];
  return (
    <Icon
      aria-label={label}
      className={cn(
        "size-3.5 shrink-0",
        status === "success" && "text-success",
        status === "running" && "animate-spin text-warning",
        (status === "fail" || status === "cancelled") && "text-destructive",
        status === "queued" && "text-muted-foreground",
        className,
      )}
    />
  );
}

export type StatKind = "cost" | "tokens" | "runtime" | "read" | "written";

const STATS: Record<StatKind, { icon: LucideIcon; label: string; hint: string }> = {
  cost: {
    icon: CircleDollarSign,
    label: "Cost",
    hint: "What the agents reported spending. Agents that report no cost count as nothing.",
  },
  tokens: {
    icon: Coins,
    label: "Tokens",
    hint: "Billed tokens across every turn: spend, not context size.",
  },
  runtime: { icon: Timer, label: "Runtime", hint: "Wall-clock time, request to finish." },
  read: {
    icon: BookOpen,
    label: "Read",
    hint: "Tokens the agents ingested fresh: input plus cache writes.",
  },
  written: { icon: PenLine, label: "Written", hint: "Tokens the agents wrote: output." },
};

/** One headline number with its icon, and what it means on hover. */
export function StatChip({
  kind,
  value,
  compact = false,
}: {
  kind: StatKind;
  value: number | null | undefined;
  compact?: boolean;
}) {
  const { icon: Icon, label, hint } = STATS[kind];
  const text =
    kind === "cost" ? fmtCost(value) : kind === "runtime" ? fmtDuration(value) : fmtTokens(value);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "inline-flex items-center gap-1 font-mono text-xs tabular-nums",
            compact
              ? "text-muted-foreground"
              : "rounded-md border bg-muted/40 px-2 py-0.5 text-foreground",
          )}
        >
          <Icon className="size-3 text-muted-foreground" aria-hidden />
          {!compact && <span className="font-sans text-muted-foreground">{label}</span>}
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-60">{hint}</TooltipContent>
    </Tooltip>
  );
}

const OWNER_ICONS: Record<OwnerIconKind, LucideIcon> = {
  engineer: UserRound,
  quality: FlaskConical,
  git: GitCommitHorizontal,
  agent: Bot,
};

/** A phase owner's icon, on a swatch of its color: identity by shape and label, not hue alone. */
export function OwnerIcon({
  icon,
  color,
  className,
}: {
  icon: OwnerIconKind;
  color: string;
  className?: string;
}) {
  const Icon = OWNER_ICONS[icon];
  return (
    <span
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px]",
        className,
      )}
      style={{ backgroundColor: color }}
      aria-hidden
    >
      <Icon className="size-2.5 text-white" strokeWidth={2.5} />
    </span>
  );
}
