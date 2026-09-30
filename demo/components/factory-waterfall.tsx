import { ChartGantt, Table2 } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useMemo,
  useRef,
  useState,
} from "react";
import { OwnerIcon, StatusGlyph } from "@/components/factory-chips";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { payloadOk } from "@/lib/factory-events";
import { fmtDuration, fmtOffset, ts } from "@/lib/factory-format";
import { type OwnerStyle, ownerStyle } from "@/lib/factory-palette";
import { adwIdOf, agentColors } from "@/lib/factory-view";
import { layoutWaterfall, type WaterfallRow } from "@/lib/factory-waterfall";
import { cn } from "@/lib/utils";
import type { FactoryEvent, FactoryRunDetail } from "../../backend/src/contract.ts";
import { adwById, remainingPlanned } from "../software-factory-acp/adw-catalog.ts";

export interface FactoryWaterfallProps {
  detail: FactoryRunDetail;
  events: FactoryEvent[];
  nowMs: number;
  selectedPhaseId: string | null;
  onSelectPhase: (phaseId: string | null) => void;
}

/** Where a bar's duration goes: outside its right end, unless that would run off the track. */
const LABEL_FITS_RIGHT_PCT = 86;

/**
 * The run as a waterfall: one row per stage, in order, time running left to right. Each bar is
 * its owner's color (the legend names them), so the eye follows the handoffs down the cascade:
 * engineer -> planner -> builder -> tests -> reviewer -> git -> documenter. Running bars pulse and
 * grow; failed bars are hatched and marked; stages still to come are dashed ghosts at the end.
 */
export function FactoryWaterfall({
  detail,
  events,
  nowMs,
  selectedPhaseId,
  onSelectPhase,
}: FactoryWaterfallProps) {
  const [mode, setMode] = useState<"chart" | "table">("chart");
  const colors = useMemo(() => agentColors(detail.agents), [detail.agents]);
  const planned = useMemo(
    () => adwById(adwIdOf(detail.adwName) ?? "")?.plannedPhases ?? [],
    [detail.adwName],
  );
  const toolCalls = useMemo(
    () =>
      events
        .filter((e) => e.type === "tool_call")
        .map((e) => ({ phaseId: e.phaseId, t: ts(e.startedAt), ok: payloadOk(e) })),
    [events],
  );
  const layout = useMemo(
    () =>
      layoutWaterfall({
        run: detail,
        phases: detail.phases,
        planned,
        remaining: remainingPlanned,
        toolCalls,
        nowMs,
      }),
    [detail, planned, toolCalls, nowMs],
  );
  const styleOf = (row: WaterfallRow): OwnerStyle => ownerStyle(row, colors);
  const runStart = ts(detail.startedAt);

  // One legend entry per owner on screen, in order of first appearance
  const legend = useMemo(() => {
    const seen = new Map<string, { label: string; style: OwnerStyle }>();
    for (const row of layout.rows) {
      const style = ownerStyle(row, colors);
      const label = row.kind === "engineer" ? "engineer" : (row.owner ?? row.kind);
      if (!seen.has(label)) seen.set(label, { label, style });
    }
    return [...seen.values()];
  }, [layout.rows, colors]);

  const selectable = layout.rows.filter((r) => r.phaseId);
  const [focusIndex, setFocusIndex] = useState(0);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const focusRow = (index: number) => {
    const clamped = Math.max(0, Math.min(selectable.length - 1, index));
    setFocusIndex(clamped);
    optionRefs.current[clamped]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") focusRow(focusIndex + 1);
    else if (event.key === "ArrowUp") focusRow(focusIndex - 1);
    else if (event.key === "Home") focusRow(0);
    else if (event.key === "End") focusRow(selectable.length - 1);
    else if (event.key === "Escape") onSelectPhase(null);
    else return;
    event.preventDefault();
  };

  return (
    <section className="@container rounded-lg border bg-card" aria-label="Run timeline">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-3 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {legend.map(({ label, style }) => (
            <span key={label} className="inline-flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-[3px]"
                style={{ backgroundColor: style.color }}
                aria-hidden
              />
              {label}
            </span>
          ))}
          <span className="hidden items-center gap-3 border-l pl-3 @md:inline-flex">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="factory-bar-fail size-2.5 rounded-[3px] bg-muted-foreground/40"
                aria-hidden
              />
              failed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-[3px] border border-dashed border-muted-foreground"
                aria-hidden
              />
              queued
            </span>
          </span>
        </div>
        <fieldset className="m-0 flex min-w-0 items-center rounded-md border p-0.5">
          <legend className="sr-only">View as</legend>
          <ModeButton active={mode === "chart"} onClick={() => setMode("chart")} label="Chart">
            <ChartGantt className="size-3.5" />
          </ModeButton>
          <ModeButton active={mode === "table"} onClick={() => setMode("table")} label="Table">
            <Table2 className="size-3.5" />
          </ModeButton>
        </fieldset>
      </header>

      {mode === "table" ? (
        <PhaseTable
          rows={layout.rows}
          runStart={runStart}
          onSelectPhase={onSelectPhase}
          selectedPhaseId={selectedPhaseId}
        />
      ) : (
        <div
          className="grid grid-cols-[3.25rem_minmax(0,1fr)] @2xl:grid-cols-[minmax(8rem,15rem)_minmax(0,1fr)]"
          style={{ gridTemplateRows: `1.75rem repeat(${layout.rows.length}, 1.75rem)` }}
        >
          {/* The axis */}
          <div className="border-b" style={{ gridColumn: 1, gridRow: 1 }} />
          <div
            style={{ gridColumn: 2, gridRow: 1 }}
            className="relative mr-3 border-b text-[10px] text-muted-foreground tabular-nums"
          >
            {layout.zonePct > 0 && (
              <span className="absolute top-1/2 left-0 hidden -translate-y-1/2 pl-1 font-medium @2xl:inline">
                request
              </span>
            )}
            {layout.axis.map((tick) => (
              <span
                key={`${tick.label}-${tick.pct}`}
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                style={{ left: `${tick.pct}%` }}
              >
                {tick.label}
              </span>
            ))}
          </div>

          {/* Gridlines, the request zone and the present, behind every row */}
          <div
            aria-hidden
            className="pointer-events-none relative mr-3"
            style={{ gridColumn: 2, gridRow: `2 / span ${Math.max(layout.rows.length, 1)}` }}
          >
            {layout.zonePct > 0 && (
              <div
                className="absolute inset-y-0 left-0 border-r bg-muted/40"
                style={{ width: `${layout.zonePct}%` }}
              />
            )}
            {layout.axis.map((tick) => (
              <div
                key={`grid-${tick.pct}`}
                className="absolute inset-y-0 w-px bg-border/70"
                style={{ left: `${tick.pct}%` }}
              />
            ))}
            {layout.ghostStartPct !== null && (
              <div
                className="absolute inset-y-0 border-l border-dashed border-border"
                style={{ left: `${layout.ghostStartPct}%` }}
              />
            )}
            {layout.nowPct !== null && (
              <div
                className="absolute inset-y-0 w-0.5 bg-primary/70"
                style={{ left: `${layout.nowPct}%` }}
              >
                <span className="absolute -top-0 left-1 rounded bg-primary px-1 text-[9px] font-medium text-primary-foreground">
                  now
                </span>
              </div>
            )}
          </div>

          {/* Rows */}
          <div
            role="listbox"
            aria-label="Stages"
            tabIndex={-1}
            onKeyDown={onKeyDown}
            className="contents"
          >
            {layout.rows.map((row, index) => {
              const style = styleOf(row);
              const selectIndex = selectable.indexOf(row);
              const selected = row.phaseId !== null && row.phaseId === selectedPhaseId;
              const rowStyle = { gridRow: index + 2 };
              const select = () => {
                if (!row.phaseId) return;
                setFocusIndex(selectIndex);
                onSelectPhase(selected ? null : row.phaseId);
              };
              return (
                <RowCells
                  key={row.key}
                  row={row}
                  style={style}
                  rowStyle={rowStyle}
                  selected={selected}
                  runStart={runStart}
                  tabIndex={selectIndex === focusIndex ? 0 : -1}
                  buttonRef={(el) => {
                    if (selectIndex >= 0) optionRefs.current[selectIndex] = el;
                  }}
                  onSelect={select}
                />
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function ModeButton({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs",
        active
          ? "bg-secondary font-medium text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
      <span className="hidden @md:inline">{label}</span>
    </button>
  );
}

function RowCells({
  row,
  style,
  rowStyle,
  selected,
  runStart,
  tabIndex,
  buttonRef,
  onSelect,
}: {
  row: WaterfallRow;
  style: OwnerStyle;
  rowStyle: CSSProperties;
  selected: boolean;
  runStart: number;
  tabIndex: number;
  buttonRef: (el: HTMLButtonElement | null) => void;
  onSelect: () => void;
}) {
  const ownerLabel = row.kind === "engineer" ? "engineer" : row.owner;
  const labelRight = row.leftPct + row.widthPct < LABEL_FITS_RIGHT_PCT;
  return (
    <>
      {/* Label cell */}
      <button
        ref={buttonRef}
        type="button"
        role="option"
        aria-selected={selected}
        aria-disabled={row.ghost}
        tabIndex={row.ghost ? -1 : tabIndex}
        onClick={onSelect}
        disabled={row.ghost}
        style={{ ...rowStyle, gridColumn: 1 }}
        className={cn(
          "flex min-w-0 items-center gap-1.5 border-b border-border/40 pr-2 pl-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-2",
          selected ? "bg-accent font-medium" : "hover:bg-muted/50",
          row.ghost && "cursor-default text-muted-foreground",
        )}
      >
        <span className="w-4 shrink-0 text-right font-mono text-[10px] text-muted-foreground tabular-nums">
          {row.seq ?? ""}
        </span>
        <OwnerIcon
          icon={style.icon}
          color={style.color}
          className={row.ghost ? "opacity-50" : undefined}
        />
        <span className="hidden min-w-0 flex-1 truncate @2xl:inline">
          {row.name}
          {ownerLabel && ownerLabel !== row.name && (
            <span className="ml-1 text-muted-foreground">· {ownerLabel}</span>
          )}
        </span>
        <StatusGlyph status={row.status} className="hidden @2xl:block" />
      </button>

      {/* Track cell */}
      <div
        style={{ ...rowStyle, gridColumn: 2 }}
        className={cn(
          "relative mr-3 border-b border-border/40 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-2",
          selected && "bg-accent/60",
        )}
      >
        {row.widthPct > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                key={row.status}
                type="button"
                tabIndex={-1}
                aria-hidden
                onClick={onSelect}
                disabled={row.ghost}
                className={cn(
                  "absolute top-1/2 h-4 -translate-y-1/2 overflow-hidden rounded-[4px] transition-[width] duration-700 ease-linear",
                  (row.status === "success" || row.status === "fail") &&
                    "motion-safe:animate-in motion-safe:zoom-in-[1.02]",
                  row.ghost
                    ? "border border-dashed border-muted-foreground/60 bg-transparent"
                    : "hover:brightness-110",
                  row.status === "running" && "animate-pulse",
                  row.status === "fail" && "factory-bar-fail",
                  selected && "ring-2 ring-ring ring-offset-1 ring-offset-background",
                )}
                style={{
                  left: `${row.leftPct}%`,
                  width: `${row.widthPct}%`,
                  backgroundColor: row.ghost ? undefined : style.color,
                }}
              >
                {row.ticks.map((tick, i) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: ticks are positional, never reordered
                    key={i}
                    className={cn(
                      "absolute bottom-0 w-px",
                      tick.ok ? "h-1.5 bg-background/70" : "h-full w-0.5 bg-destructive",
                    )}
                    style={{ left: `${tick.xPct}%` }}
                  />
                ))}
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-72">
              <BarTooltip row={row} ownerLabel={ownerLabel} runStart={runStart} />
            </TooltipContent>
          </Tooltip>
        )}
        {row.durationMs !== null && !row.ghost && (
          <span
            className={cn(
              "pointer-events-none absolute top-1/2 -translate-y-1/2 px-1 font-mono text-[10px] whitespace-nowrap text-muted-foreground tabular-nums",
              !labelRight && "-translate-x-full",
            )}
            style={{ left: `${labelRight ? row.leftPct + row.widthPct : row.leftPct}%` }}
          >
            {fmtDuration(row.durationMs)}
            {row.attempt > 0 && ` · attempt ${row.attempt + 1}/${row.retries + 1}`}
          </span>
        )}
      </div>
    </>
  );
}

function BarTooltip({
  row,
  ownerLabel,
  runStart,
}: {
  row: WaterfallRow;
  ownerLabel: string | null;
  runStart: number;
}) {
  const facts: Array<[string, string]> = [
    ["status", row.status === "fail" ? "failed" : row.status],
    ["owner", ownerLabel ?? "—"],
  ];
  if (row.startedAt !== null) facts.push(["started", `+${fmtOffset(row.startedAt - runStart)}`]);
  if (row.durationMs !== null) facts.push(["duration", fmtDuration(row.durationMs)]);
  if (row.retries > 0) facts.push(["attempt", `${row.attempt + 1} of ${row.retries + 1}`]);
  if (row.ticks.length > 0) {
    const failed = row.ticks.filter((t) => !t.ok).length;
    facts.push(["tool calls", `${row.ticks.length}${failed ? ` (${failed} failed)` : ""}`]);
  }
  return (
    <div className="space-y-1">
      <div className="font-medium">{row.name}</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px]">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="opacity-70">{k}</dt>
            <dd className="font-mono tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The same rows as a table: every value the chart encodes, readable without color. */
function PhaseTable({
  rows,
  runStart,
  selectedPhaseId,
  onSelectPhase,
}: {
  rows: WaterfallRow[];
  runStart: number;
  selectedPhaseId: string | null;
  onSelectPhase: (phaseId: string | null) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            <th className="px-3 py-1.5 font-medium">#</th>
            <th className="px-3 py-1.5 font-medium">stage</th>
            <th className="px-3 py-1.5 font-medium">owner</th>
            <th className="px-3 py-1.5 font-medium">status</th>
            <th className="px-3 py-1.5 text-right font-medium">started</th>
            <th className="px-3 py-1.5 text-right font-medium">duration</th>
            <th className="px-3 py-1.5 text-right font-medium">tool calls</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.key}
              className={cn(
                "border-b border-border/40 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-2",
                row.phaseId && "cursor-pointer hover:bg-muted/50",
                row.phaseId === selectedPhaseId && "bg-accent",
                row.ghost && "text-muted-foreground",
              )}
              onClick={() =>
                row.phaseId && onSelectPhase(row.phaseId === selectedPhaseId ? null : row.phaseId)
              }
            >
              <td className="px-3 py-1 font-mono tabular-nums">{row.seq ?? ""}</td>
              <td className="px-3 py-1">{row.name}</td>
              <td className="px-3 py-1">{row.kind === "engineer" ? "engineer" : row.owner}</td>
              <td className="px-3 py-1">
                <span className="inline-flex items-center gap-1">
                  <StatusGlyph status={row.status} />
                  {row.status === "fail" ? "failed" : row.status}
                </span>
              </td>
              <td className="px-3 py-1 text-right font-mono tabular-nums">
                {row.startedAt !== null ? `+${fmtOffset(row.startedAt - runStart)}` : "—"}
              </td>
              <td className="px-3 py-1 text-right font-mono tabular-nums">
                {fmtDuration(row.durationMs)}
              </td>
              <td className="px-3 py-1 text-right font-mono tabular-nums">
                {row.ticks.length || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
