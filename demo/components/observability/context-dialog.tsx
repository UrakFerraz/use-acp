import type { UsageUpdate } from "@agentclientprotocol/sdk";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { savedContextReport } from "@/lib/claude-context";
import type { ObservabilityFilters } from "@/lib/observability-api";
import {
  buildContextTree,
  type ContextGrouping,
  contextDetail,
  contextState,
  flattenTree,
  groupContexts,
  rootContextFromAggregate,
  turnContextRows,
} from "@/lib/observability-context";
import {
  contextKindLabel,
  harnessStyle,
  modelEffortLabel,
  seriesColor,
  vendorStyle,
} from "@/lib/observability-dimensions";
import {
  formatAgo,
  formatDuration,
  formatTimestamp,
  formatTokenCount,
  sessionAggregates,
} from "@/lib/usage";
import { cn } from "@/lib/utils";
import type { ContextPoint, ContextScopeView } from "../../../backend/src/contract.ts";
import type { SessionId, TurnTiming, TurnUsage } from "../../../src/state/types.js";
import {
  type ClaudeContext,
  type ContextProbe,
  useClaudeContext,
} from "../../hooks/use-claude-context.js";
import { useContexts } from "../../hooks/use-contexts.js";
import { useNow } from "../../hooks/use-now.js";
import { useSessionContexts } from "../../hooks/use-session-contexts.js";
import { ContextBreakdown } from "./context-breakdown";
import { ContextGauge } from "./context-gauge";
import { ContextLane, laneTitle } from "./context-lane";
import { ContextTimelineChart } from "./context-timeline-chart";
import { DataTable, EmptyRow, HeadRow, Td, Th } from "./table-parts";
import { TokenSplit } from "./token-detail";

function Stat({ label, children, tone }: { label: string; children: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0 rounded-md border bg-muted/40 px-3 py-2">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className={cn("truncate text-base font-semibold tabular-nums", tone)}>{children}</dd>
    </div>
  );
}

const count = (value: number | null) => (value === null ? "—" : formatTokenCount(value));

/** "+12.5k" or "-3,200": what a turn adds to the window, with its direction. */
function signed(value: number): string {
  const rounded = Math.round(value);
  return `${rounded > 0 ? "+" : rounded < 0 ? "-" : ""}${formatTokenCount(Math.abs(rounded))}`;
}

/**
 * One context window in depth: whose it is and what it runs on, how full it is and has been, how
 * fast it fills, and its occupancy over time. An agent that reports no window says so and shows
 * the tokens it spent, which is all there is to know about it.
 */
export function ContextWindowDetail({
  context,
  points,
  color,
  hasMore,
  onLoadMore,
}: {
  context: ContextScopeView;
  points: ContextPoint[];
  color: string;
  hasMore?: boolean;
  onLoadMore?: () => void;
}) {
  const now = useNow(true, 5000);
  const detail = useMemo(() => contextDetail(context, points), [context, points]);
  const vendor = vendorStyle(context.vendor);
  const hasWindow = detail.state.reporting === "full";
  const lastAt = detail.lastSnapshotAt ? Date.parse(detail.lastSnapshotAt) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-sm font-semibold">{laneTitle(context)}</span>
        {contextKindLabel(context.kind) !== laneTitle(context) && (
          <Badge variant="secondary" className="text-[10px]">
            {contextKindLabel(context.kind)}
          </Badge>
        )}
        <Badge variant="outline" className="text-[10px]">
          {context.agentName ?? context.agentId}
        </Badge>
        {context.vendor && (
          <Badge variant="outline" className="text-[10px]">
            {vendor.label}
          </Badge>
        )}
        {context.harness !== "direct" && context.harness !== context.agentId && (
          <Badge variant="outline" className="text-[10px]">
            {harnessStyle(context.harness).label}
          </Badge>
        )}
        {modelEffortLabel(context.model, context.effort) && (
          <Badge variant="outline" className="font-mono text-[10px]">
            {modelEffortLabel(context.model, context.effort)}
          </Badge>
        )}
      </div>
      {(context.models.length > 1 || context.efforts.length > 1) && (
        <p className="text-[11px] text-muted-foreground">
          Ran on {context.models.join(", ") || "one model"}
          {context.efforts.length > 0 && ` at ${context.efforts.join(", ")}`}
        </p>
      )}

      <ContextGauge
        state={detail.state}
        used={detail.used}
        size={detail.size}
        peakUsed={detail.peakUsed}
        className="w-full"
      />

      {hasWindow ? (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Used">{count(detail.used)}</Stat>
          <Stat
            label="Free"
            tone={detail.state.level === "critical" ? "text-destructive" : undefined}
          >
            {count(detail.free)}
          </Stat>
          <Stat label="Window">{count(detail.size)}</Stat>
          <Stat label="Peak">
            {count(detail.peakUsed)}
            {detail.peakPercent !== null && (
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                {detail.peakPercent}%
              </span>
            )}
          </Stat>
          <Stat label="Growth per turn">
            {detail.growthPerTurn === null ? "—" : signed(detail.growthPerTurn)}
          </Stat>
          <Stat label="Turns left at this rate">
            {detail.turnsLeft === null ? "—" : `~${detail.turnsLeft.toLocaleString()}`}
          </Stat>
          <Stat label="Compactions">{detail.compactions}</Stat>
          <Stat label="Last reading">
            {lastAt === null ? "—" : formatAgo(Math.max(0, now - lastAt))}
          </Stat>
        </dl>
      ) : (
        <div className="space-y-3 rounded-md border bg-muted/20 p-3">
          <p className="text-xs text-muted-foreground">
            {context.agentName ?? context.agentId} does not report a context window, so there is
            nothing to measure its occupancy against.
            {context.totalTokens > 0 && " These are the tokens its turns spent."}
          </p>
          {context.totalTokens > 0 && <TokenSplit dense usage={context} turns={context.turns} />}
        </div>
      )}

      {points.length > 0 && (
        <section aria-label="Over time" className="space-y-2">
          <h3 className="text-xs font-semibold">Over time</h3>
          <div className="space-y-2 rounded-md border bg-muted/20 p-3">
            <ContextTimelineChart points={points} color={color} />
            {hasMore && onLoadMore && (
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onLoadMore}>
                Load later points
              </Button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * A window turn by turn, newest first: how full each turn found it and left it. A turn no reading
 * belongs to shows none; a turn that compacted says so beside its change.
 */
export function ContextTurns({
  points,
  hasMore,
  onLoadMore,
}: {
  points: ContextPoint[];
  hasMore?: boolean;
  onLoadMore?: () => void;
}) {
  const rows = useMemo(() => turnContextRows(points).reverse(), [points]);
  const percent = (used: number | null, size: number | null) =>
    used !== null && size !== null && size > 0 ? ` · ${Math.round((used / size) * 100)}%` : "";
  return (
    <div className="rounded-md border">
      <DataTable>
        <thead>
          <HeadRow>
            <Th>#</Th>
            <Th>Time</Th>
            <Th numeric>Before</Th>
            <Th numeric>After</Th>
            <Th numeric>Change</Th>
            <Th numeric>Prompt</Th>
            <Th numeric>Output</Th>
            <Th numeric>Duration</Th>
            <Th>Model</Th>
          </HeadRow>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <EmptyRow colSpan={9}>
              No turns recorded in this window yet. Each finished prompt appears here.
            </EmptyRow>
          ) : (
            rows.map((row) => (
              <tr key={row.turnId ?? row.index} className="border-b last:border-b-0">
                <Td className="font-medium tabular-nums">{row.index}</Td>
                <Td muted>{formatTimestamp(Date.parse(row.at))}</Td>
                <Td numeric muted>
                  {count(row.before)}
                </Td>
                <Td numeric strong>
                  {count(row.after)}
                  <span className="font-normal text-muted-foreground">
                    {percent(row.after, row.size)}
                  </span>
                </Td>
                <Td numeric>
                  {row.delta === null ? "—" : signed(row.delta)}
                  {row.compacted && (
                    <Badge variant="outline" className="ml-1.5 text-[10px]">
                      compacted
                    </Badge>
                  )}
                </Td>
                <Td numeric>{count(row.promptTokens)}</Td>
                <Td numeric>{count(row.outputTokens)}</Td>
                <Td numeric>{formatDuration(row.durationMs) ?? "—"}</Td>
                <Td muted className="font-mono text-[11px]">
                  {modelEffortLabel(row.model, row.effort) ?? "—"}
                </Td>
              </tr>
            ))
          )}
        </tbody>
      </DataTable>
      {hasMore && onLoadMore && (
        <div className="border-t p-3 text-center">
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onLoadMore}>
            Load later turns
          </Button>
        </div>
      )}
    </div>
  );
}

type View = "breakdown" | "window" | "turns";

const VIEWS: Array<{ value: View; label: string }> = [
  { value: "breakdown", label: "Breakdown" },
  { value: "window", label: "Window" },
  { value: "turns", label: "Turns" },
];

export interface LiveSession {
  sessionId: string;
  agentName: string;
  sessionUsage: UsageUpdate | null;
  turnUsages: TurnUsage[];
  turnTimings: TurnTiming[];
}

/** The chat's session as its own window, for when the backend cannot be reached. */
function LiveSessionContext({ live, breakdown }: { live: LiveSession; breakdown: ClaudeContext }) {
  const { sessionId, agentName, sessionUsage, turnUsages, turnTimings } = live;
  const offlineRoot = useMemo(() => {
    const id = sessionId as SessionId;
    const [agg] = sessionAggregates(
      [],
      { [id]: sessionUsage },
      { [id]: turnUsages },
      { [id]: turnTimings },
    );
    return agg ? rootContextFromAggregate({ ...agg, agentName }) : null;
  }, [sessionId, agentName, sessionUsage, turnUsages, turnTimings]);
  return <SessionContext sessionId={sessionId} offlineRoot={offlineRoot} breakdown={breakdown} />;
}

/**
 * A session's context windows: the main one in depth and, when it spawned teammates, factory
 * agents or subagents, a lane for each to switch to. It follows the database as the reporter
 * saves, with undelivered rows on top; with the backend away it is `offlineRoot`, the window as
 * this tab knows it.
 */
function SessionContext({
  sessionId,
  offlineRoot = null,
  initialContextId = null,
  breakdown,
}: {
  sessionId: string;
  offlineRoot?: ContextScopeView | null;
  /** The window to open on; the session's main one when not given */
  initialContextId?: string | null;
  /** The session's `/context` report, for an agent that gives one; it is about the main window */
  breakdown?: ClaudeContext;
}) {
  const now = useNow(true, 5000);
  const [picked, setPicked] = useState<string | null>(initialContextId);
  const [chosenView, setView] = useState<View | null>(null);
  const { contexts, timelines, status, hasMore, loadMore } = useSessionContexts(sessionId, {
    offlineRoot,
  });

  const ordered = useMemo(() => flattenTree(buildContextTree(contexts)), [contexts]);
  const colorOf = useMemo(
    () => new Map(ordered.map((node, i) => [node.context.contextId, seriesColor(i)])),
    [ordered],
  );
  const selected =
    ordered.find((node) => node.context.contextId === picked)?.context ??
    ordered[0]?.context ??
    null;

  // The report is the main window's. Asked live when this tab can; else, and until the first
  // answer, the last one saved with the window's snapshots
  const main = ordered[0]?.context;
  const saved = useMemo(() => {
    const read = savedContextReport(main?.report?.report);
    return read && main?.report ? { report: read, at: Date.parse(main.report.at) } : null;
  }, [main?.report]);
  const asked = breakdown && breakdown.status !== "off" ? breakdown : null;
  const report = (asked || saved) && (
    <ContextBreakdown
      report={asked?.report ?? saved?.report ?? null}
      updatedAt={asked?.report ? asked.updatedAt : (saved?.at ?? null)}
      busy={asked?.busy}
      loading={asked?.status === "loading"}
      error={asked?.error}
      onRefresh={asked?.refresh}
    />
  );
  // The report is the session's own window's: a teammate's or subagent's has none
  const isMain = selected !== null && selected.contextId === main?.contextId;
  const views = VIEWS.filter((v) => v.value !== "breakdown" || (report && isMain));
  const view = views.find((v) => v.value === chosenView)?.value ?? (views[0]?.value as View);

  // A session that has not taken a turn has no window on record yet, and can still be asked
  if (!selected && report) return report;
  if (!selected) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        {status === "loading" || status === "idle"
          ? "Loading…"
          : "No context window recorded for this session yet. Send a prompt to see it here."}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {status === "offline" && (
        <p className="text-[11px] text-muted-foreground">
          The observability backend cannot be reached: this is the window as this tab knows it.
        </p>
      )}
      {ordered.length > 1 && (
        <section aria-label="Context windows" className="space-y-1">
          <h3 className="text-xs font-semibold">Context windows · {ordered.length}</h3>
          <div className="space-y-0.5 rounded-md border p-1">
            {ordered.map((node) => {
              const id = node.context.contextId;
              return (
                <ContextLane
                  key={id}
                  compact
                  context={node.context}
                  depth={node.depth}
                  points={timelines[id] ?? []}
                  color={colorOf.get(id) ?? seriesColor(0)}
                  selected={id === selected.contextId}
                  onSelect={() => setPicked(id)}
                  now={now}
                />
              );
            })}
          </div>
        </section>
      )}
      <div role="tablist" aria-label="Context detail" className="flex gap-1">
        {views.map((v) => (
          <Button
            key={v.value}
            role="tab"
            aria-selected={view === v.value}
            variant={view === v.value ? "secondary" : "ghost"}
            size="sm"
            className="h-7 text-xs"
            onClick={() => setView(v.value)}
          >
            {v.label}
          </Button>
        ))}
      </div>
      {view === "breakdown" ? (
        report
      ) : view === "window" ? (
        <ContextWindowDetail
          context={selected}
          points={timelines[selected.contextId] ?? []}
          color={colorOf.get(selected.contextId) ?? seriesColor(0)}
          hasMore={hasMore(selected.contextId)}
          onLoadMore={() => loadMore(selected.contextId)}
        />
      ) : (
        <ContextTurns
          points={timelines[selected.contextId] ?? []}
          hasMore={hasMore(selected.contextId)}
          onLoadMore={() => loadMore(selected.contextId)}
        />
      )}
    </div>
  );
}

const GROUP_HEADS: Record<ContextGrouping, string> = {
  engine: "Engine",
  model: "Model",
  session: "Session",
};

function groupName(by: ContextGrouping, group: ReturnType<typeof groupContexts>[number]): string {
  if (by === "engine") return group.label ?? group.key;
  if (by === "model") return group.key || "No model reported";
  const root = group.contexts.find((c) => c.kind === "session" && c.parentContextId === null);
  return root?.label ?? `${group.key.slice(0, 16)}…`;
}

/**
 * Context windows across sessions, gathered by engine, model or session: one row per group with
 * its fullest window, opening to the group's windows. Picking a window shows it in depth, inside
 * the session it belongs to.
 */
function GroupedContexts({ by, filters }: { by: ContextGrouping; filters?: ObservabilityFilters }) {
  const now = useNow(true, 5000);
  const { contexts, status, truncated } = useContexts(filters);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [picked, setPicked] = useState<ContextScopeView | null>(null);
  const groups = useMemo(() => groupContexts(contexts, by), [contexts, by]);

  if (picked) {
    return (
      <div className="space-y-3">
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 h-7 gap-1.5 text-xs text-muted-foreground"
          onClick={() => setPicked(null)}
        >
          <ArrowLeft className="size-3.5" />
          All windows
        </Button>
        <SessionContext
          key={picked.contextId}
          sessionId={picked.sessionId}
          initialContextId={picked.contextId}
        />
      </div>
    );
  }
  if (status === "offline") {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        Comparing windows across sessions needs the observability backend, which cannot be reached.
      </p>
    );
  }
  if (groups.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        {status === "loading" ? "Loading…" : "No context windows recorded for these filters yet."}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div className="rounded-md border">
        <DataTable>
          <thead>
            <HeadRow>
              <Th>{GROUP_HEADS[by]}</Th>
              <Th numeric>Windows</Th>
              <Th>Fullest window</Th>
              <Th numeric>Resident</Th>
              <Th numeric>Window size</Th>
              <Th numeric>Compactions</Th>
              <Th numeric>Last active</Th>
            </HeadRow>
          </thead>
          <tbody>
            {groups.map((group) => {
              const open = group.key === openKey;
              const silent = group.contexts.length - group.reporting;
              return (
                <Fragment key={group.key}>
                  <tr
                    onClick={() => setOpenKey(open ? null : group.key)}
                    aria-expanded={open}
                    className={cn(
                      "cursor-pointer border-b transition-colors hover:bg-muted/50",
                      open && "bg-muted/60",
                    )}
                  >
                    <Td className="max-w-56 font-medium">
                      <button type="button" className="flex items-center gap-1.5 text-left">
                        <ChevronRight
                          aria-hidden
                          className={cn(
                            "size-3.5 shrink-0 transition-transform",
                            open && "rotate-90",
                          )}
                        />
                        <span className="truncate">{groupName(by, group)}</span>
                      </button>
                    </Td>
                    <Td numeric>
                      {group.contexts.length}
                      {silent > 0 && group.reporting > 0 && (
                        <span className="ml-1 text-muted-foreground">({silent} unmeasured)</span>
                      )}
                    </Td>
                    <Td>
                      {group.fullest ? (
                        <ContextGauge
                          state={contextState(group.fullest)}
                          used={group.fullest.used}
                          size={group.fullest.size}
                          peakUsed={group.fullest.peakUsed}
                          className="w-36"
                        />
                      ) : (
                        <span className="text-[11px] text-muted-foreground italic">
                          No window reported
                        </span>
                      )}
                    </Td>
                    <Td numeric>{group.reporting > 0 ? formatTokenCount(group.used) : "—"}</Td>
                    <Td numeric>
                      {group.sizes.length > 0 ? group.sizes.map(formatTokenCount).join(" · ") : "—"}
                    </Td>
                    <Td numeric>{group.compactions || "—"}</Td>
                    <Td numeric muted>
                      {formatAgo(Math.max(0, now - Date.parse(group.lastAt)))}
                    </Td>
                  </tr>
                  {open && (
                    <tr className="border-b bg-muted/20">
                      <td colSpan={7} className="p-1">
                        {group.contexts.map((context, i) => (
                          <ContextLane
                            key={context.contextId}
                            context={context}
                            depth={0}
                            points={[]}
                            color={seriesColor(i)}
                            selected={false}
                            onSelect={() => setPicked(context)}
                            now={now}
                          />
                        ))}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </DataTable>
      </div>
      {truncated && (
        <p className="px-1 text-[11px] text-muted-foreground">
          Showing the {contexts.length} most recently active windows; older ones are left out.
        </p>
      )}
    </div>
  );
}

/** One session's windows in depth ("this"), or every window gathered by a dimension */
export type ContextScope = "this" | ContextGrouping;

const SCOPES: Array<{ value: ContextScope; label: string }> = [
  { value: "this", label: "This session" },
  { value: "engine", label: "By engine" },
  { value: "model", label: "By model" },
  { value: "session", label: "By session" },
];

/**
 * The context modal: one session's windows in depth, or every window gathered by engine, model
 * or session. Its body is mounted only while it is open, so a closed modal fetches and polls
 * nothing.
 */
export function ContextDialog({
  open,
  onOpenChange,
  live,
  session = null,
  initialScope = "this",
  filters,
  probe = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The chat's session, with what this tab holds of it live */
  live: LiveSession | null;
  /**
   * A session to show that this tab is not in (a row of the dashboard), by what the database
   * has of it. "This session" is about `live`, else this; with neither it is not offered.
   */
  session?: { sessionId: string; label?: string | null } | null;
  initialScope?: ContextScope;
  /** Narrows the grouped scopes, e.g. to the dashboard's filters */
  filters?: ObservabilityFilters;
  /** How to ask `live`'s session for its `/context` report; null when it has none to give */
  probe?: ContextProbe | null;
}) {
  const [chosen, setChosen] = useState<ContextScope>(initialScope);
  const target = live?.sessionId ?? session?.sessionId ?? null;
  const scope: ContextScope = chosen === "this" && !target ? "engine" : chosen;
  // Asked only while the modal shows this session: a closed modal sends the agent nothing
  const breakdown = useClaudeContext(live?.sessionId ?? null, probe, open && scope === "this");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Context</DialogTitle>
          <DialogDescription>
            {scope === "this"
              ? live
                ? `${live.agentName} · Session ${live.sessionId.slice(0, 16)}…`
                : (session?.label ?? `Session ${target?.slice(0, 16)}…`)
              : `Context windows across sessions, by ${GROUP_HEADS[scope].toLowerCase()}`}
          </DialogDescription>
        </DialogHeader>
        <div role="tablist" aria-label="Scope" className="flex flex-wrap gap-1">
          {SCOPES.filter((s) => s.value !== "this" || target).map((s) => (
            <Button
              key={s.value}
              role="tab"
              aria-selected={scope === s.value}
              variant={scope === s.value ? "secondary" : "ghost"}
              size="sm"
              className="h-7 text-xs"
              onClick={() => setChosen(s.value)}
            >
              {s.label}
            </Button>
          ))}
        </div>
        <div className="-mr-2 min-h-0 flex-1 overflow-y-auto pr-2">
          {open &&
            (scope === "this" ? (
              live ? (
                <LiveSessionContext key={live.sessionId} live={live} breakdown={breakdown} />
              ) : (
                target && <SessionContext key={target} sessionId={target} />
              )
            ) : (
              <GroupedContexts key={scope} by={scope} filters={filters} />
            ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
