import { type Bot, Factory, GitBranch, MessageSquare, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { contextState } from "@/lib/observability-context";
import {
  contextKindLabel,
  harnessStyle,
  modelEffortLabel,
  vendorStyle,
} from "@/lib/observability-dimensions";
import { formatAgo, formatCosts, formatTokenCount } from "@/lib/usage";
import { cn } from "@/lib/utils";
import type { ContextKind, ContextPoint, ContextScopeView } from "../../../backend/src/contract.ts";
import { ContextGauge } from "./context-gauge";
import { ContextSparkline } from "./context-sparkline";

const KIND_ICONS: Record<ContextKind, typeof Bot> = {
  session: MessageSquare,
  teammate: Users,
  factory_agent: Factory,
  subagent: GitBranch,
};

/** Activity this recent pulses the lane's dot */
const LIVE_MS = 10_000;

export function laneTitle(context: ContextScopeView): string {
  if (context.kind === "session" && context.parentContextId === null) return "Main session";
  return context.label ?? context.contextId.slice(0, 16);
}

/** "sonnet · high", with "+1" when the context switched model or effort along the way. */
function ModelBadge({ context }: { context: ContextScopeView }) {
  const label = modelEffortLabel(context.model, context.effort);
  if (!label) return null;
  const switches = Math.max(0, context.models.length - 1) + Math.max(0, context.efforts.length - 1);
  return (
    <Badge variant="outline" className="gap-1 font-mono text-[10px]">
      {label}
      {switches > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="cursor-help rounded bg-muted px-1 text-muted-foreground">
              +{switches}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            Ran on {context.models.join(", ") || "one model"}
            {context.efforts.length > 0 && ` at ${context.efforts.join(", ")}`}
          </TooltipContent>
        </Tooltip>
      )}
    </Badge>
  );
}

/**
 * One context window as a row: who owns it, what it runs on, how full it is and was, and what it
 * spent. Indented under the context that spawned it, with a connector line.
 */
export function ContextLane({
  context,
  depth,
  points,
  color,
  selected,
  onSelect,
  compact,
  now,
}: {
  context: ContextScopeView;
  depth: number;
  points: ContextPoint[];
  color: string;
  selected: boolean;
  onSelect: () => void;
  compact?: boolean;
  now: number;
}) {
  const Icon = KIND_ICONS[context.kind];
  const state = contextState(context);
  const since = now - Date.parse(context.lastAt);
  const live = since >= 0 && since < LIVE_MS;
  const cost = formatCosts(context.costsByCurrency);
  const vendor = vendorStyle(context.vendor);
  // The lane's color is its series color: the footprint's layer and the sparkline wear it too

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "relative flex w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-transparent px-3 py-2.5 text-left text-xs",
        "hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        selected && "border-border bg-muted/60",
      )}
      style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}
    >
      <span
        aria-hidden
        className="absolute inset-y-2 left-0 w-1 rounded-full"
        style={{ backgroundColor: color }}
      />
      <div className="relative flex min-w-0 flex-1 basis-56 items-center gap-2">
        {depth > 0 && (
          <span aria-hidden className="absolute top-1/2 -left-3 h-px w-2.5 bg-border" />
        )}
        <span className="relative flex size-6 shrink-0 items-center justify-center rounded bg-muted">
          <Icon className="size-3.5 text-muted-foreground" aria-hidden />
          {live && (
            <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-success motion-safe:animate-pulse">
              <span className="sr-only">active now</span>
            </span>
          )}
        </span>
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-medium">{laneTitle(context)}</span>
            {!compact && depth > 0 && (
              <span className="text-[10px] text-muted-foreground">
                {contextKindLabel(context.kind)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {!compact &&
              depth === 0 &&
              context.harness !== "direct" &&
              context.harness !== context.agentId && (
                <Badge variant="secondary" className="text-[10px]">
                  {harnessStyle(context.harness).label}
                </Badge>
              )}
            {!compact && (
              <Badge variant="outline" className="text-[10px]" title={vendor.label}>
                {context.agentName ?? context.agentId}
              </Badge>
            )}
            <ModelBadge context={context} />
          </div>
        </div>
      </div>

      <ContextGauge
        state={state}
        used={context.used}
        size={context.size}
        peakUsed={context.peakUsed}
        className="w-36 shrink-0"
      />

      {!compact && <ContextSparkline points={points} color={color} />}

      <dl className="flex shrink-0 gap-4 tabular-nums">
        <div>
          <dt className="text-[10px] text-muted-foreground">Tokens</dt>
          <dd className="font-medium">
            {context.totalTokens > 0 ? formatTokenCount(context.totalTokens) : "—"}
          </dd>
        </div>
        {!compact && (
          <div>
            <dt className="text-[10px] text-muted-foreground">Cache</dt>
            <dd>
              {context.cacheHitRate === null ? "—" : `${Math.round(context.cacheHitRate * 100)}%`}
            </dd>
          </div>
        )}
        <div>
          <dt className="text-[10px] text-muted-foreground">Cost</dt>
          <dd>{cost ?? "—"}</dd>
        </div>
        {!compact && (
          <div className="w-16">
            <dt className="text-[10px] text-muted-foreground">Last</dt>
            <dd>{formatAgo(Math.max(0, since))}</dd>
          </div>
        )}
      </dl>
    </button>
  );
}
