import type { ContextState } from "@/lib/observability-context";
import { formatTokenCount } from "@/lib/usage";
import { cn } from "@/lib/utils";

export const LEVEL_FILL = {
  ok: "bg-success",
  warn: "bg-warning",
  critical: "bg-destructive",
} as const;

/**
 * How full one context window is: a meter whose fill carries the level (ok, warn, critical) with
 * a tick where it peaked. An agent that reports tokens but no window, or nothing at all, says so
 * instead of showing a 0% that would read as "empty".
 */
export function ContextGauge({
  state,
  used,
  size,
  peakUsed,
  className,
}: {
  state: ContextState;
  used: number | null;
  size: number | null;
  peakUsed: number | null;
  className?: string;
}) {
  if (state.reporting !== "full" || state.percent === null || !size || used === null) {
    return (
      <div className={cn("text-[11px] text-muted-foreground italic", className)}>
        {state.reporting === "tokens-only" ? "No window reported" : "No usage reported"}
      </div>
    );
  }

  const fill = Math.min(100, (used / size) * 100);
  const peak = peakUsed !== null && peakUsed > used ? Math.min(100, (peakUsed / size) * 100) : null;
  const label = `${state.percent}% of the context window: ${formatTokenCount(used)} of ${formatTokenCount(size)} tokens${
    peak !== null ? `, peaked at ${Math.round(peak)}%` : ""
  }`;

  return (
    <div className={cn("space-y-1", className)}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" title={label} className="relative h-1.5 w-full rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full motion-safe:transition-[width] motion-safe:duration-500",
            LEVEL_FILL[state.level ?? "ok"],
          )}
          style={{ width: `${fill}%` }}
        />
        {peak !== null && (
          <div
            aria-hidden
            className="absolute -top-0.5 h-2.5 w-0.5 rounded-full bg-foreground/50"
            style={{ left: `calc(${peak}% - 1px)` }}
          />
        )}
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span className={cn(state.level === "critical" && "font-medium text-destructive")}>
          {state.percent}%
        </span>
        <span>
          {formatTokenCount(used)} / {formatTokenCount(size)}
        </span>
      </div>
    </div>
  );
}
