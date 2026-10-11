import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { seriesColor } from "@/lib/observability-dimensions";
import {
  type AggregatedUsage,
  costPerMillion,
  formatCost,
  formatCosts,
  formatShare,
  formatTokenCount,
  type GlobalMetrics,
  type TokenKind,
  tokenParts,
} from "@/lib/usage";
import { DataTable, HeadRow, Swatch, Td, Th } from "./table-parts";

/** One fixed slot per kind, so a kind keeps its color whichever parts a usage has. */
const KIND_COLOR: Record<TokenKind, string> = {
  input: seriesColor(0),
  cachedRead: seriesColor(1),
  cachedWrite: seriesColor(2),
  output: seriesColor(3),
  thought: seriesColor(4),
};

/** A count as the tables abbreviate it, with the exact figure on hover. */
function Count({ value }: { value: number }) {
  return (
    <span title={`${Math.round(value).toLocaleString()} tokens`}>
      {formatTokenCount(Math.round(value))}
    </span>
  );
}

/**
 * A usage apart by kind of token: one stacked bar, and under it each kind's count and share (and
 * its average per turn, when the turns are known). The kinds never overlap, so the rows add up to
 * the total.
 */
export function TokenSplit({
  usage,
  turns,
  dense,
}: {
  usage: AggregatedUsage;
  turns?: number;
  dense?: boolean;
}) {
  const parts = tokenParts(usage);
  const sum = parts.reduce((total, part) => total + part.tokens, 0);
  const beside = parts.find((part) => part.kind === "thought")?.tokens ?? 0;
  const thoughtInOutput = Math.max(0, usage.thoughtTokens - beside);
  const perTurn = turns !== undefined && turns > 0;
  return (
    <div className="space-y-2">
      <div
        role="img"
        aria-label={`Tokens by type: ${parts
          .map((part) => `${part.label} ${formatShare(part.share)}`)
          .join(", ")}`}
        className="flex h-2 gap-px overflow-hidden rounded-full bg-muted"
      >
        {parts.map((part) =>
          part.tokens > 0 ? (
            <div
              key={part.kind}
              title={`${part.label}: ${formatTokenCount(part.tokens)} (${formatShare(part.share)})`}
              style={{
                width: `${(part.share ?? 0) * 100}%`,
                backgroundColor: KIND_COLOR[part.kind],
              }}
            />
          ) : null,
        )}
      </div>
      <DataTable>
        <thead>
          <HeadRow>
            <Th dense={dense}>Type</Th>
            <Th dense={dense} numeric>
              Tokens
            </Th>
            <Th dense={dense} numeric>
              Share
            </Th>
            {perTurn && (
              <Th dense={dense} numeric>
                Per turn
              </Th>
            )}
          </HeadRow>
        </thead>
        <tbody>
          {parts.map((part) => (
            <tr key={part.kind} className="border-b">
              <Td dense={dense}>
                <span className="flex items-center gap-2">
                  <Swatch color={KIND_COLOR[part.kind]} />
                  {part.label}
                </span>
              </Td>
              <Td dense={dense} numeric>
                <Count value={part.tokens} />
              </Td>
              <Td dense={dense} numeric muted>
                {formatShare(part.share)}
              </Td>
              {perTurn && (
                <Td dense={dense} numeric muted>
                  <Count value={part.tokens / (turns as number)} />
                </Td>
              )}
            </tr>
          ))}
          <tr>
            <Td dense={dense} strong>
              Total
            </Td>
            <Td dense={dense} numeric strong>
              <Count value={sum} />
            </Td>
            <Td dense={dense} />
            {perTurn && (
              <Td dense={dense} numeric muted>
                <Count value={sum / (turns as number)} />
              </Td>
            )}
          </tr>
        </tbody>
      </DataTable>
      {thoughtInOutput > 0 && (
        <p className="px-1 text-[11px] text-muted-foreground">
          Output includes {formatTokenCount(thoughtInOutput)} thought tokens.
        </p>
      )}
    </div>
  );
}

function Row({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b py-2 text-xs last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium tabular-nums">
        {value}
        {detail && <span className="ml-1.5 font-normal text-muted-foreground">{detail}</span>}
      </dd>
    </div>
  );
}

/**
 * The filters' spend in detail: tokens by type on one side, and on the other what they cost, at
 * what rate, and how much of the spend had a cost at all.
 */
export function TokenDetail({ metrics }: { metrics: GlobalMetrics }) {
  const { totalCost, turns, paidTokens, zeroCostTokens, unreportedCostTokens } = metrics;
  // Only the database says what each turn cost: this tab alone has none of the three
  const costed = paidTokens + zeroCostTokens + unreportedCostTokens;
  const byCostState = (tokens: number) =>
    costed > 0 ? (
      <>
        <Count value={tokens} />
        <span className="ml-1.5 font-normal text-muted-foreground">
          {formatShare(tokens / costed)}
        </span>
      </>
    ) : (
      "—"
    );
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold sm:text-base">Tokens and cost</CardTitle>
        <CardDescription className="text-xs">
          What the spend is made of, and what the agents reported it cost
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-2">
        <section aria-label="Tokens by type" className="space-y-2">
          <h3 className="text-xs font-semibold">Tokens by type</h3>
          <TokenSplit usage={metrics} turns={turns} />
          <p className="px-1 text-[11px] text-muted-foreground">
            Prompt {formatTokenCount(metrics.promptTokens)} (input and cache)
            {metrics.cacheHitRate !== null && ` · ${metrics.cacheHitRate}% read from cache`}
            {metrics.partialTurns > 0 &&
              ` · ${metrics.partialTurns} ${metrics.partialTurns === 1 ? "turn" : "turns"} counted by the last call only, so these are lower bounds`}
          </p>
        </section>
        <section aria-label="Cost" className="space-y-2">
          <h3 className="text-xs font-semibold">Cost</h3>
          <dl>
            <Row label="Total" value={formatCosts(metrics.costsByCurrency) ?? "—"} />
            <Row
              label="Per 1M tokens"
              value={formatCost(costPerMillion(totalCost, paidTokens)) ?? "—"}
              detail={paidTokens > 0 && totalCost ? "over paid turns" : undefined}
            />
            <Row
              label="Per turn"
              value={
                (totalCost && turns > 0
                  ? formatCost({ amount: totalCost.amount / turns, currency: totalCost.currency })
                  : null) ?? "—"
              }
              detail={turns > 0 ? `${turns.toLocaleString()} turns` : undefined}
            />
            <Row label="Tokens on paid turns" value={byCostState(paidTokens)} />
            <Row label="Tokens at zero cost" value={byCostState(zeroCostTokens)} />
            <Row label="Tokens with no cost reported" value={byCostState(unreportedCostTokens)} />
          </dl>
          <p className="px-1 text-[11px] text-muted-foreground">
            Agents report one cost per turn, not a price per token type, so cost is not split into
            input, output and cache.
          </p>
        </section>
      </CardContent>
    </Card>
  );
}
