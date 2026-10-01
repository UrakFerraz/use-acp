import { useMemo, useState } from "react";
import { footprintSeries } from "@/lib/observability-context";
import { formatTimestamp, formatTokenCount } from "@/lib/usage";
import { cn } from "@/lib/utils";
import type { ContextPoint } from "../../../backend/src/contract.ts";
import { Swatch } from "./table-parts";

const W = 600;
const H = 120;

export interface FootprintSeries {
  contextId: string;
  label: string;
  color: string;
}

/**
 * How many tokens sit in context windows across the whole run, over time: one stacked step area
 * per context (each at its latest snapshot), so the top edge is the run's resident total. The
 * legend names every layer and toggles it; hovering reads out the step under the pointer.
 */
export function ContextFootprint({
  series,
  timelines,
}: {
  series: FootprintSeries[];
  timelines: Record<string, ContextPoint[]>;
}) {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [hover, setHover] = useState<number | null>(null);

  const visible = useMemo(() => series.filter((s) => !hidden.has(s.contextId)), [series, hidden]);
  const steps = useMemo(
    () =>
      footprintSeries(
        Object.fromEntries(visible.map((s) => [s.contextId, timelines[s.contextId] ?? []])),
      ),
    [visible, timelines],
  );

  const chart = useMemo(() => {
    if (steps.length === 0) return null;
    const start = steps[0]?.at ?? 0;
    const last = steps[steps.length - 1]?.at ?? start;
    const end = last + Math.max(1000, (last - start) * 0.02);
    const peak = Math.max(1, ...steps.map((s) => s.total));
    const x = (at: number) => ((at - start) / (end - start)) * W;
    const y = (value: number) => H - (value / peak) * (H - 4);

    const layers = visible.map((s, k) => {
      const below = (i: number) =>
        visible.slice(0, k).reduce((sum, v) => sum + (steps[i]?.byContext[v.contextId] ?? 0), 0);
      const top: string[] = [];
      const bottom: string[] = [];
      steps.forEach((step, i) => {
        const x0 = x(step.at);
        const x1 = x(steps[i + 1]?.at ?? end);
        const lo = below(i);
        const hi = lo + (step.byContext[s.contextId] ?? 0);
        top.push(`${x0},${y(hi)} ${x1},${y(hi)}`);
        bottom.unshift(`${x1},${y(lo)} ${x0},${y(lo)}`);
      });
      return { ...s, points: [...top, ...bottom].join(" ") };
    });
    return { layers, x, peak, start, end };
  }, [steps, visible]);

  const readout = hover !== null ? steps[hover] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
        {series.map((s) => {
          const off = hidden.has(s.contextId);
          return (
            <button
              key={s.contextId}
              type="button"
              aria-pressed={!off}
              onClick={() =>
                setHidden((prev) => {
                  const next = new Set(prev);
                  if (next.has(s.contextId)) next.delete(s.contextId);
                  else next.add(s.contextId);
                  return next;
                })
              }
              className={cn(
                "flex items-center gap-1.5 rounded px-1 text-muted-foreground hover:text-foreground",
                off && "line-through opacity-50",
              )}
            >
              <Swatch color={s.color} />
              {s.label}
            </button>
          );
        })}
      </div>

      {chart ? (
        <div className="relative">
          <span className="pointer-events-none absolute top-0 left-0 text-[10px] text-muted-foreground tabular-nums">
            peak {formatTokenCount(chart.peak)}
          </span>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="h-28 w-full"
            role="img"
            aria-label={`Tokens resident across ${visible.length} context windows over time, peaking at ${formatTokenCount(chart.peak)}`}
            onMouseLeave={() => setHover(null)}
            onMouseMove={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              const at =
                chart.start + ((event.clientX - box.left) / box.width) * (chart.end - chart.start);
              let index = 0;
              for (let i = 0; i < steps.length; i++) if ((steps[i]?.at ?? 0) <= at) index = i;
              setHover(index);
            }}
          >
            <line
              x1={0}
              x2={W}
              y1={H - 0.5}
              y2={H - 0.5}
              className="stroke-border"
              vectorEffect="non-scaling-stroke"
            />
            {chart.layers.map((layer) => (
              <polygon
                key={layer.contextId}
                points={layer.points}
                fill={layer.color}
                fillOpacity={0.55}
                stroke="var(--background)"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {readout && (
              <line
                x1={chart.x(readout.at)}
                x2={chart.x(readout.at)}
                y1={0}
                y2={H}
                className="stroke-foreground/40"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          {readout && (
            <div className="pointer-events-none absolute top-1 right-1 rounded-md border bg-popover px-2 py-1.5 text-[11px] shadow-sm">
              <div className="font-medium">
                {formatTimestamp(readout.at)} · {formatTokenCount(readout.total)} resident
              </div>
              {visible.map((s) =>
                readout.byContext[s.contextId] === undefined ? null : (
                  <div
                    key={s.contextId}
                    className="flex items-center gap-1.5 text-muted-foreground"
                  >
                    <Swatch color={s.color} />
                    {s.label}: {formatTokenCount(readout.byContext[s.contextId] ?? 0)}
                  </div>
                ),
              )}
            </div>
          )}
        </div>
      ) : (
        <p className="py-6 text-center text-xs text-muted-foreground">
          No context window reported its occupancy yet.
        </p>
      )}
    </div>
  );
}
