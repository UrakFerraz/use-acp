import { useMemo, useState } from "react";
import { detectCompactions } from "@/lib/observability-context";
import { modelEffortLabel } from "@/lib/observability-dimensions";
import { formatCost, formatDuration, formatTimestamp, formatTokenCount } from "@/lib/usage";
import type { ContextPoint } from "../../../backend/src/contract.ts";
import { Swatch } from "./table-parts";

const W = 600;
const TOP = 120; // occupancy band
const GAP = 12;
const BARS = 48; // per-turn tokens band
const H = TOP + GAP + BARS;
const BAR_W = 4;

/** What a point says, in words: the tooltip and the screen reader read the same text. */
export function describePoint(p: ContextPoint): string {
  const when = formatTimestamp(Date.parse(p.at));
  if (p.kind === "snapshot") {
    const window = p.used === null ? "no occupancy" : `${formatTokenCount(p.used)} used`;
    const size = p.size ? ` of ${formatTokenCount(p.size)}` : "";
    const cost =
      p.costAmount !== null
        ? `, ${formatCost({ amount: p.costAmount, currency: p.costCurrency ?? "USD" })} so far`
        : "";
    return `${when}: ${window}${size}${cost}`;
  }
  const model = modelEffortLabel(p.model, p.effort);
  const tokens =
    p.totalTokens === null
      ? "no tokens reported"
      : `${formatTokenCount(p.totalTokens)} tokens (in ${formatTokenCount(p.inputTokens ?? 0)}, cached ${formatTokenCount(p.cachedReadTokens ?? 0)}, out ${formatTokenCount(p.outputTokens ?? 0)})`;
  const took = formatDuration(p.durationMs);
  return `${when}: turn, ${tokens}${took ? `, ${took}` : ""}${model ? ` on ${model}` : ""}`;
}

/**
 * One context over time. Above: occupancy as an area against the window size (dashed). Below:
 * each turn's tokens as a bar, cached reads, fresh input and output stacked. Vertical rules mark
 * compactions and model or effort switches. Hover or arrow keys move a cursor across the points.
 */
export function ContextTimelineChart({
  points,
  color,
  vendor,
}: {
  points: ContextPoint[];
  color: string;
  /** OpenAI's input already includes its cached reads, so its fresh input is the difference */
  vendor: string | null;
}) {
  const [active, setActive] = useState<number | null>(null);

  const chart = useMemo(() => {
    if (points.length === 0) return null;
    // Evenly spaced in order, not by time: a session left idle for days would otherwise crush
    // every point to one edge. The readout and the axis ends carry the times.
    const step = points.length > 1 ? (W - 8) / (points.length - 1) : 0;
    const xs = new Map(points.map((p, i) => [p, points.length > 1 ? 4 + i * step : W / 2]));
    const x = (p: ContextPoint) => xs.get(p) ?? 0;
    const snapshots = points.filter((p) => p.kind === "snapshot" && p.used !== null);
    const turns = points.filter((p) => p.kind === "turn" && p.totalTokens !== null);
    const ceiling = Math.max(1, ...snapshots.map((p) => Math.max(p.size ?? 0, p.used ?? 0)));
    const y = (v: number) => TOP - (v / ceiling) * (TOP - 4);
    const turnPeak = Math.max(1, ...turns.map((p) => p.totalTokens ?? 0));
    const barH = (v: number) => (v / turnPeak) * BARS;

    const line = snapshots
      .map((p, i) => `${i === 0 ? "M" : "L"}${x(p).toFixed(1)},${y(p.used ?? 0).toFixed(1)}`)
      .join(" ");
    const first = snapshots[0];
    const last = snapshots[snapshots.length - 1];
    const area =
      first && last ? `${line} L${x(last).toFixed(1)},${TOP} L${x(first).toFixed(1)},${TOP} Z` : "";
    // The window only changes when the agent says so: a step, never a slope between readings
    const sized = snapshots.filter((p) => p.size && p.size > 0);
    const sizeLine = sized
      .map((p, i) =>
        i === 0
          ? `M${x(p).toFixed(1)},${y(p.size ?? 0).toFixed(1)}`
          : `H${x(p).toFixed(1)} V${y(p.size ?? 0).toFixed(1)}`,
      )
      .join(" ");

    const markers: Array<{ point: ContextPoint; label: string }> = detectCompactions(points).map(
      (point) => ({ point, label: "compacted" }),
    );
    let previous: string | null = null;
    for (const p of points) {
      const now = modelEffortLabel(p.model, p.effort);
      if (now && previous && now !== previous) markers.push({ point: p, label: `→ ${now}` });
      if (now) previous = now;
    }
    // Every marker gets its rule; only those with room get their label
    markers.sort((a, b) => x(a.point) - x(b.point));
    let lastLabel = Number.NEGATIVE_INFINITY;
    const labelled = markers.map((m) => {
      const show = x(m.point) - lastLabel >= 80;
      if (show) lastLabel = x(m.point);
      return { ...m, show };
    });
    return {
      x,
      y,
      line,
      area,
      sizeLine,
      turns,
      barH,
      markers: labelled,
      snapshotsCount: snapshots.length,
    };
  }, [points]);

  if (!chart) {
    return <p className="py-6 text-center text-xs text-muted-foreground">No points yet.</p>;
  }

  const current = active === null ? null : points[active];
  const move = (delta: number) =>
    setActive((i) =>
      Math.max(0, Math.min(points.length - 1, (i ?? (delta > 0 ? -1 : points.length)) + delta)),
    );

  return (
    <div className="space-y-2">
      <div
        tabIndex={0}
        role="slider"
        aria-label="Context timeline: arrow keys step through its points"
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={active === null ? 1 : active + 1}
        aria-valuetext={current ? describePoint(current) : "No point selected"}
        className="relative rounded focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") move(1);
          else if (event.key === "ArrowLeft") move(-1);
          else if (event.key === "Home") setActive(0);
          else if (event.key === "End") setActive(points.length - 1);
          else if (event.key === "Escape") setActive(null);
          else return;
          event.preventDefault();
        }}
        onBlur={() => setActive(null)}
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-48 w-full"
          aria-hidden="true"
          onMouseLeave={() => setActive(null)}
          onMouseMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const ratio = (event.clientX - box.left) / box.width;
            const index = Math.round(ratio * (points.length - 1));
            setActive(Math.max(0, Math.min(points.length - 1, index)));
          }}
        >
          <line x1={0} x2={W} y1={TOP + 0.5} y2={TOP + 0.5} className="stroke-border" />
          <line x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} className="stroke-border" />
          {chart.sizeLine && (
            <path
              d={chart.sizeLine}
              fill="none"
              className="stroke-muted-foreground"
              strokeWidth={1}
              strokeDasharray="4 3"
            />
          )}
          {chart.area && <path d={chart.area} fill={color} opacity={0.1} />}
          {chart.line && (
            <path
              d={chart.line}
              fill="none"
              stroke={color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}
          {chart.turns.map((p) => {
            const cached = chart.barH(p.cachedReadTokens ?? 0);
            const input = p.inputTokens ?? 0;
            const fresh = chart.barH(
              vendor === "openai" ? Math.max(0, input - (p.cachedReadTokens ?? 0)) : input,
            );
            const out = chart.barH((p.outputTokens ?? 0) + (p.thoughtTokens ?? 0));
            const bx = chart.x(p) - BAR_W / 2;
            return (
              <g key={`${p.at}-${p.turnId}`}>
                <rect
                  x={bx}
                  y={H - cached}
                  width={BAR_W}
                  height={cached}
                  fill={color}
                  opacity={0.35}
                />
                <rect x={bx} y={H - cached - fresh} width={BAR_W} height={fresh} fill={color} />
                <rect
                  x={bx}
                  y={H - cached - fresh - out}
                  width={BAR_W}
                  height={out}
                  className="fill-foreground/50"
                  rx={1}
                />
              </g>
            );
          })}
          {chart.markers.map((m) => (
            <g key={`${m.point.at}-${m.label}`}>
              <line
                x1={chart.x(m.point)}
                x2={chart.x(m.point)}
                y1={0}
                y2={TOP}
                className="stroke-muted-foreground"
                strokeWidth={1}
              />
              {m.show && (
                <text x={chart.x(m.point) + 3} y={10} className="fill-muted-foreground text-[9px]">
                  {m.label}
                </text>
              )}
            </g>
          ))}
          {current && (
            <line
              x1={chart.x(current)}
              x2={chart.x(current)}
              y1={0}
              y2={H}
              className="stroke-foreground/50"
            />
          )}
          {current?.kind === "snapshot" && current.used !== null && (
            <circle
              cx={chart.x(current)}
              cy={chart.y(current.used)}
              r={4}
              fill={color}
              className="stroke-background"
              strokeWidth={2}
            />
          )}
        </svg>
        <div
          className="flex justify-between text-[10px] text-muted-foreground tabular-nums"
          aria-hidden
        >
          <span>{formatTimestamp(Date.parse(points[0]?.at ?? ""))}</span>
          <span>in order, not to time scale</span>
          <span>{formatTimestamp(Date.parse(points[points.length - 1]?.at ?? ""))}</span>
        </div>
        <div aria-live="polite" className="min-h-4 text-[11px] text-muted-foreground">
          {current
            ? describePoint(current)
            : `${chart.snapshotsCount} snapshots · ${chart.turns.length} turns`}
        </div>
      </div>
      <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Swatch color={color} /> Used
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="w-3 border-t border-dashed border-muted-foreground" /> Window
        </span>
        <span className="flex items-center gap-1.5">
          <Swatch color={color} className="opacity-35" /> Cached input
        </span>
        <span className="flex items-center gap-1.5">
          <Swatch color="var(--foreground)" className="opacity-50" /> Output
        </span>
      </div>
    </div>
  );
}
