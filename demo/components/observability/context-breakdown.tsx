import { RefreshCw } from "lucide-react";
import { type CSSProperties, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  type ClaudeContextReport,
  type ContextCategory,
  type ContextTokens,
  contextGrid,
} from "@/lib/claude-context";
import { seriesColor } from "@/lib/observability-dimensions";
import { formatAgo, formatTokenCount } from "@/lib/usage";
import { cn } from "@/lib/utils";
import { useNow } from "../../hooks/use-now.js";
import { DataTable, HeadRow, Td, Th } from "./table-parts";

/** Squares per row, and rows, of the grid: the shape `/context` draws */
const COLUMNS = 20;
const ROWS = 10;
/** Rows a list shows before "Show all" */
const LIST_PREVIEW = 8;

// Past the validated series every color is the neutral one, which is what seriesColor answers
const NEUTRAL = seriesColor(Number.POSITIVE_INFINITY);

/**
 * A category's color, by what it is, so it keeps it from one report to the next. The agent's own
 * prompt and tools share the neutral, as `/context` draws them; a category this list does not
 * know takes the last slot. The color is never the only signal: every row is also named.
 */
function categoryColor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.startsWith("system")) return NEUTRAL;
  if (lower.startsWith("messages")) return seriesColor(0);
  if (lower.startsWith("skills")) return seriesColor(1);
  if (lower.startsWith("memory")) return seriesColor(2);
  if (lower.startsWith("custom agents")) return seriesColor(3);
  if (lower.startsWith("mcp")) return seriesColor(4);
  return seriesColor(5);
}

const BUFFER_STYLE: CSSProperties = {
  backgroundImage:
    "repeating-linear-gradient(45deg, var(--muted-foreground) 0 1px, transparent 1px 4px)",
};

/** One square of the grid or of the legend: filled, outlined (free) or hatched (buffer). */
function Square({
  kind,
  color,
  className,
}: {
  kind: ContextCategory["kind"];
  color?: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block rounded-[3px]",
        kind !== "used" && "border border-muted-foreground/40",
        kind === "deferred" && "border-dashed",
        className,
      )}
      style={
        kind === "used" ? { backgroundColor: color } : kind === "buffer" ? BUFFER_STYLE : undefined
      }
    />
  );
}

function CategoryRows({ categories }: { categories: ContextCategory[] }) {
  return categories.map((category) => (
    <tr key={category.name} className="border-b last:border-b-0">
      <Td dense>
        <span className="flex items-center gap-2">
          <Square
            kind={category.kind}
            color={categoryColor(category.name)}
            className="size-3 shrink-0"
          />
          {category.name}
        </span>
      </Td>
      <Td dense numeric title={`${category.tokens.toLocaleString()} tokens`}>
        {category.text}
      </Td>
      <Td dense numeric muted>
        {category.percent === null ? "—" : `${category.percent}%`}
      </Td>
    </tr>
  ));
}

/** One of the report's lists, grouped as `/context` groups it, cut short until asked for all. */
function ItemList<T extends ContextTokens>({
  title,
  hint,
  items,
  groupOf,
  nameOf,
}: {
  title: string;
  hint?: string;
  items: T[];
  groupOf?: (item: T) => string;
  nameOf: (item: T) => string;
}) {
  const [all, setAll] = useState(false);
  const groups = useMemo(() => {
    const shown = all ? items : items.slice(0, LIST_PREVIEW);
    const byGroup = new Map<string, T[]>();
    for (const item of shown) {
      const key = groupOf?.(item) ?? "";
      byGroup.set(key, [...(byGroup.get(key) ?? []), item]);
    }
    return [...byGroup];
  }, [items, all, groupOf]);
  if (items.length === 0) return null;
  const total = items.reduce((sum, item) => sum + item.tokens, 0);

  return (
    <section aria-label={title} className="space-y-1">
      <h3 className="flex items-baseline gap-1.5 text-xs font-semibold">
        {title}
        <span className="font-normal text-muted-foreground">
          · {items.length} · {formatTokenCount(total)} tokens{hint ? ` · ${hint}` : ""}
        </span>
      </h3>
      <div className="rounded-md border px-3 py-2">
        {groups.map(([group, rows]) => (
          <div key={group} className="py-1">
            {group && <p className="text-[11px] text-muted-foreground">{group}</p>}
            <ul>
              {rows.map((item) => (
                <li
                  key={`${group}/${nameOf(item)}`}
                  className="flex items-baseline justify-between gap-3 py-0.5 text-xs"
                >
                  <span className="min-w-0 truncate font-mono text-[11px]" title={nameOf(item)}>
                    {nameOf(item)}
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {item.text} tokens
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {items.length > LIST_PREVIEW && (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 h-6 text-[11px] text-muted-foreground"
            onClick={() => setAll(!all)}
          >
            {all ? "Show fewer" : `Show all ${items.length}`}
          </Button>
        )}
      </div>
    </section>
  );
}

export interface ContextBreakdownProps {
  report: ClaudeContextReport | null;
  /** When the report was read; null when there is none */
  updatedAt: number | null;
  /** A turn is running: the report is from before it, and cannot be read again yet */
  busy?: boolean;
  loading?: boolean;
  error?: string | null;
  /** Reads the report again; absent for a saved report nobody here can ask for */
  onRefresh?: () => void;
}

/**
 * What a Claude session's context window is made of, laid out as Claude Code's own `/context`:
 * the totals, the grid, usage by category, and the lists behind the categories (MCP tools, custom
 * agents, memory files, skills). The figures are the agent's estimates, printed as it prints them.
 */
export function ContextBreakdown({
  report,
  updatedAt,
  busy,
  loading,
  error,
  onRefresh,
}: ContextBreakdownProps) {
  const now = useNow(true, 5000);
  const cells = useMemo(() => (report ? contextGrid(report, COLUMNS * ROWS) : []), [report]);

  const status = (
    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
      <span aria-live="polite">
        {error ? (
          <span className="text-destructive">{error}</span>
        ) : updatedAt === null ? (
          busy ? (
            "Waiting for the turn to end: the agent answers between turns"
          ) : (
            "Reading the context report…"
          )
        ) : (
          <>
            Estimated by the agent · read {formatAgo(Math.max(0, now - updatedAt))}
            {busy && " · from before the running turn"}
          </>
        )}
      </span>
      {onRefresh && (
        <Button
          variant="outline"
          size="sm"
          className="h-6 gap-1.5 text-[11px]"
          disabled={busy || loading}
          onClick={onRefresh}
        >
          <RefreshCw className={cn("size-3", loading && "motion-safe:animate-spin")} />
          Refresh
        </Button>
      )}
    </div>
  );
  if (!report) return status;

  const inWindow = report.categories.filter((c) => c.kind !== "deferred");
  const deferred = report.categories.filter((c) => c.kind === "deferred");
  const buffer = report.categories.find((c) => c.kind === "buffer");
  const used = formatTokenCount(report.usedTokens);
  const max = formatTokenCount(report.maxTokens);

  return (
    <div className="space-y-4">
      {status}

      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-lg font-semibold tabular-nums">
          {used} / {max} tokens
        </span>
        {report.percent !== null && (
          <span className="text-sm text-muted-foreground tabular-nums">{report.percent}%</span>
        )}
        {report.model && (
          <span className="font-mono text-[11px] text-muted-foreground">{report.model}</span>
        )}
      </div>

      <div className="grid items-start gap-4 md:grid-cols-[auto_minmax(0,1fr)]">
        <div
          role="img"
          aria-label={`Context window: ${used} of ${max} tokens used${
            report.percent === null ? "" : `, ${report.percent}%`
          }`}
          className="grid w-fit gap-[3px]"
          style={{ gridTemplateColumns: `repeat(${COLUMNS}, 0.75rem)` }}
        >
          {cells.map((cell, i) => {
            const category = cell.kind === "used" ? report.categories[cell.category] : undefined;
            return (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: squares have no identity but their place
                key={i}
                title={category ? `${category.name}: ${category.text} tokens` : undefined}
                className="flex"
              >
                <Square
                  kind={cell.kind}
                  color={category ? categoryColor(category.name) : undefined}
                  className="size-3"
                />
              </span>
            );
          })}
        </div>

        <div className="rounded-md border">
          <DataTable>
            <thead>
              <HeadRow>
                <Th dense>Estimated usage by category</Th>
                <Th dense numeric>
                  Tokens
                </Th>
                <Th dense numeric>
                  Of window
                </Th>
              </HeadRow>
            </thead>
            <tbody>
              <CategoryRows categories={inWindow} />
            </tbody>
          </DataTable>
        </div>
      </div>

      <p className="text-xs">
        <span className="font-semibold">Auto-compact window:</span>{" "}
        <span className="text-muted-foreground tabular-nums">
          {max} tokens{buffer && ` · ${buffer.text} kept as its buffer`}
        </span>
      </p>

      {deferred.length > 0 && (
        <section aria-label="Outside the window" className="space-y-1">
          <h3 className="flex items-baseline gap-1.5 text-xs font-semibold">
            Outside the window
            <span className="font-normal text-muted-foreground">
              · loaded on demand, not counted above
            </span>
          </h3>
          <div className="rounded-md border">
            <DataTable>
              <tbody>
                <CategoryRows categories={deferred} />
              </tbody>
            </DataTable>
          </div>
        </section>
      )}

      <ItemList
        title="MCP tools"
        hint={deferred.some((c) => /mcp/i.test(c.name)) ? "loaded on demand" : undefined}
        items={report.mcpTools}
        groupOf={(tool) => tool.server}
        nameOf={(tool) => tool.name}
      />
      <ItemList
        title="Custom agents"
        items={report.agents}
        groupOf={(agent) => agent.source}
        nameOf={(agent) => agent.name}
      />
      <ItemList
        title="Memory files"
        items={report.memoryFiles}
        groupOf={(file) => file.type}
        nameOf={(file) => file.path}
      />
      <ItemList
        title="Skills"
        items={report.skills}
        groupOf={(skill) => skill.source}
        nameOf={(skill) => skill.name}
      />
    </div>
  );
}
