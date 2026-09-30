import { useMemo } from "react";
import { detectCompactions, downsample } from "@/lib/observability-context";
import type { ContextPoint } from "../../../backend/src/contract.ts";

const WIDTH = 120;
const HEIGHT = 28;
const PAD = 2;

/**
 * A context's occupancy over its snapshots: a 2px line of `used` against the window size (so the
 * height means "how full", not a scale of its own), downsampled to about 48 points with peaks
 * kept, and a small tick below each compaction. Decorative beside the gauge, which carries the
 * numbers.
 */
export function ContextSparkline({
  points,
  color = "currentColor",
  maxPoints = 48,
}: {
  points: ContextPoint[];
  color?: string;
  maxPoints?: number;
}) {
  const shape = useMemo(() => {
    const series = downsample(points, maxPoints);
    if (series.length < 2) return null;
    // Evenly spaced in order, as the timeline chart is
    const ceiling = Math.max(
      1,
      ...series.map((p) => (p.size && p.size > 0 ? p.size : (p.used ?? 0))),
    );
    const step = (WIDTH - 2 * PAD) / (series.length - 1);
    const xs = new Map(series.map((p, i) => [p, PAD + i * step]));
    const x = (p: ContextPoint) => xs.get(p) ?? PAD;
    const y = (p: ContextPoint) => HEIGHT - PAD - ((p.used ?? 0) / ceiling) * (HEIGHT - 2 * PAD);
    const line = series
      .map((p, i) => `${i === 0 ? "M" : "L"}${x(p).toFixed(1)},${y(p).toFixed(1)}`)
      .join(" ");
    const area = `${line} L${x(series[series.length - 1] as ContextPoint).toFixed(1)},${HEIGHT - PAD} L${PAD},${HEIGHT - PAD} Z`;
    // A compaction lands on the kept point it fell into
    const compactions = detectCompactions(points)
      .map((p) => series.find((s) => s.at >= p.at))
      .filter((p): p is ContextPoint => p !== undefined)
      .map((p) => x(p));
    return { line, area, compactions };
  }, [points, maxPoints]);

  if (!shape) {
    return <div className="h-7 w-[120px]" aria-hidden />;
  }
  return (
    <svg
      width={WIDTH}
      height={HEIGHT}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <path d={shape.area} fill={color} opacity={0.1} />
      <path
        d={shape.line}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {[...new Set(shape.compactions)].map((cx) => (
        <line
          key={cx}
          x1={cx}
          x2={cx}
          y1={HEIGHT - PAD}
          y2={HEIGHT + 2}
          className="stroke-muted-foreground"
          strokeWidth={1.5}
        />
      ))}
    </svg>
  );
}
