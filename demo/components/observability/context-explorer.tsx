import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { buildContextTree, type ContextNode, flattenTree } from "@/lib/observability-context";
import { seriesColor, vendorStyle } from "@/lib/observability-dimensions";
import { formatCosts, formatTokenCount } from "@/lib/usage";
import { cn } from "@/lib/utils";
import type { ContextPoint, ContextScopeView } from "../../../backend/src/contract.ts";
import { useNow } from "../../hooks/use-now.js";
import { ContextFootprint } from "./context-footprint";
import { ContextLane, laneTitle } from "./context-lane";
import { ContextTimelineChart } from "./context-timeline-chart";

type Grouping = "tree" | "agent" | "model";

const GROUPINGS: Array<{ value: Grouping; label: string }> = [
  { value: "tree", label: "Tree" },
  { value: "agent", label: "By agent" },
  { value: "model", label: "By model" },
];

export interface ContextExplorerProps {
  contexts: ContextScopeView[];
  timelines?: Record<string, ContextPoint[]>;
  selectedContextId: string | null;
  onSelectContext: (contextId: string | null) => void;
  variant: "full" | "compact";
  hasMore?: (contextId: string) => boolean;
  onLoadMore?: (contextId: string) => void;
}

function sumCosts(contexts: ContextScopeView[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of contexts) {
    for (const [currency, amount] of Object.entries(c.costsByCurrency)) {
      out[currency] = (out[currency] ?? 0) + amount;
    }
  }
  return out;
}

/** A group's header: how many windows, what they spent, what they cost. */
function Subtotal({ label, contexts }: { label: string; contexts: ContextScopeView[] }) {
  const tokens = contexts.reduce((sum, c) => sum + c.totalTokens, 0);
  return (
    <div className="flex items-center justify-between border-b px-3 pt-3 pb-1 text-[11px] font-medium text-muted-foreground">
      <span>
        {label} · {contexts.length} {contexts.length === 1 ? "window" : "windows"}
      </span>
      <span className="tabular-nums">
        {formatTokenCount(tokens)} tokens · {formatCosts(sumCosts(contexts)) ?? "no cost"}
      </span>
    </div>
  );
}

/**
 * Every context window of a session: the main one and each teammate, factory agent or subagent it
 * spawned, as lanes (a tree by default, or grouped by agent or model). The full variant adds the
 * run's resident-token footprint above and the selected context's timeline below; the compact
 * variant (the chat's usage sheet) keeps lanes lean and opens a timeline inline.
 */
export function ContextExplorer({
  contexts,
  timelines = {},
  selectedContextId,
  onSelectContext,
  variant,
  hasMore,
  onLoadMore,
}: ContextExplorerProps) {
  const [grouping, setGrouping] = useState<Grouping>("tree");
  const now = useNow(true, 5000);
  const compact = variant === "compact";

  const ordered = useMemo(() => flattenTree(buildContextTree(contexts)), [contexts]);
  // Color follows the context (its place in the tree), not the grouping or the filter
  const colorOf = useMemo(
    () => new Map(ordered.map((node, i) => [node.context.contextId, seriesColor(i)])),
    [ordered],
  );

  const groups = useMemo((): Array<{ label: string | null; nodes: ContextNode[] }> => {
    if (grouping === "tree" || compact) return [{ label: null, nodes: ordered }];
    const byKey = new Map<string, ContextNode[]>();
    for (const node of ordered) {
      const c = node.context;
      const key =
        grouping === "agent"
          ? `${c.agentName ?? c.agentId} · ${vendorStyle(c.vendor).label}`
          : (c.model ?? "No model reported");
      byKey.set(key, [...(byKey.get(key) ?? []), { ...node, depth: 0 }]);
    }
    return [...byKey.entries()].map(([label, nodes]) => ({ label, nodes }));
  }, [grouping, compact, ordered]);

  // The footprint only means something once some window reported its occupancy
  const occupancy = Object.values(timelines).some((points) =>
    points.some((p) => p.kind === "snapshot" && p.used !== null),
  );

  if (contexts.length === 0) {
    return (
      <p className="py-8 text-center text-xs text-muted-foreground">
        No context windows recorded for this session yet.
      </p>
    );
  }

  const selected = contexts.find((c) => c.contextId === selectedContextId) ?? null;
  const panel = (context: ContextScopeView) => (
    <div className="space-y-2 rounded-md border bg-muted/20 p-3">
      <ContextTimelineChart
        points={timelines[context.contextId] ?? []}
        color={colorOf.get(context.contextId) ?? seriesColor(0)}
        vendor={context.vendor}
      />
      {hasMore?.(context.contextId) && onLoadMore && (
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          onClick={() => onLoadMore(context.contextId)}
        >
          Load later points
        </Button>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {!compact && ordered.length > 1 && occupancy && (
        <ContextFootprint
          series={ordered.map((node) => ({
            contextId: node.context.contextId,
            label: laneTitle(node.context),
            color: colorOf.get(node.context.contextId) ?? seriesColor(0),
          }))}
          timelines={timelines}
        />
      )}

      {!compact && ordered.length > 1 && (
        <div role="radiogroup" aria-label="Arrange lanes" className="flex gap-1">
          {GROUPINGS.map((g) => (
            <Button
              key={g.value}
              role="radio"
              aria-checked={grouping === g.value}
              variant={grouping === g.value ? "secondary" : "ghost"}
              size="sm"
              className="h-7 text-xs"
              onClick={() => setGrouping(g.value)}
            >
              {g.label}
            </Button>
          ))}
        </div>
      )}

      <div className={cn("space-y-0.5", !compact && "rounded-md border p-1")}>
        {groups.map((group) => (
          <div key={group.label ?? "tree"}>
            {group.label && (
              <Subtotal label={group.label} contexts={group.nodes.map((n) => n.context)} />
            )}
            {group.nodes.map((node) => {
              const id = node.context.contextId;
              const isSelected = id === selectedContextId;
              return (
                <div key={id}>
                  <ContextLane
                    context={node.context}
                    depth={node.depth}
                    points={timelines[id] ?? []}
                    color={colorOf.get(id) ?? seriesColor(0)}
                    selected={isSelected}
                    onSelect={() => onSelectContext(isSelected ? null : id)}
                    compact={compact}
                    now={now}
                  />
                  {compact && isSelected && <div className="px-2 pb-2">{panel(node.context)}</div>}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {!compact && selected && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold">{laneTitle(selected)} over time</h3>
          {panel(selected)}
        </div>
      )}
    </div>
  );
}
