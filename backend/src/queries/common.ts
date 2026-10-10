import { z } from "zod";
import type { TokenTotals } from "../contract.ts";

/** `?agentId=` arrives as an empty string; treat it as "not filtering". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

export const filterSchema = z.object({
  from: optional(z.iso.datetime()),
  to: optional(z.iso.datetime()),
  agentId: optional(z.string().min(1).max(100)),
  model: optional(z.string().min(1).max(200)),
  sessionId: optional(z.string().min(1).max(200)),
  harness: optional(z.string().min(1).max(100)),
  vendor: optional(z.string().min(1).max(100)),
  effort: optional(z.string().min(1).max(100)),
  contextId: optional(z.string().min(1).max(200)),
  contextKind: optional(z.enum(["session", "teammate", "factory_agent", "subagent"])),
});

export type Filters = z.infer<typeof filterSchema>;

export interface Where {
  /** `WHERE ...` with $n placeholders, or an empty string */
  sql: string;
  params: unknown[];
}

/**
 * Builds the WHERE clause every read shares. Values only ever travel as bound parameters; the
 * SQL text is assembled from the fixed fragments below.
 */
export function buildWhere(kinds: string[], filters: Filters, extra: string[] = []): Where {
  const params: unknown[] = [kinds];
  const conditions = ["kind = ANY($1)", ...extra];
  const add = (fragment: string, value: unknown) => {
    params.push(value);
    conditions.push(fragment.replace("?", `$${params.length}`));
  };

  if (filters.from) add("occurred_at >= ?", filters.from);
  if (filters.to) add("occurred_at <= ?", filters.to);
  if (filters.agentId) add("agent_id = ?", filters.agentId);
  if (filters.model) add("model = ?", filters.model);
  if (filters.sessionId) add("session_id = ?", filters.sessionId);
  if (filters.harness) add("harness = ?", filters.harness);
  if (filters.vendor) add("vendor = ?", filters.vendor);
  if (filters.effort) add("effort = ?", filters.effort);
  if (filters.contextId) add("context_id = ?", filters.contextId);
  if (filters.contextKind) add("context_kind = ?", filters.contextKind);

  return { sql: `WHERE ${conditions.join(" AND ")}`, params };
}

/** pg returns bigint and numeric as strings; a null stays null. */
export function num(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

export function roundedOrNull(value: unknown): number | null {
  const n = num(value);
  return n === null ? null : Math.round(n);
}

/** cached reads over prompt tokens; null when nothing was prompted. */
export function hitRate(cachedRead: unknown, prompt: unknown): number | null {
  const p = num(prompt);
  return p && p > 0 ? (num(cachedRead) ?? 0) / p : null;
}

/** SQL fragment: the six token sums plus prompt tokens, as float8 so pg returns numbers. */
export const TOKEN_SUMS = `
  coalesce(sum(input_tokens), 0)::float8 AS input_tokens,
  coalesce(sum(output_tokens), 0)::float8 AS output_tokens,
  coalesce(sum(thought_tokens), 0)::float8 AS thought_tokens,
  coalesce(sum(cached_read_tokens), 0)::float8 AS cached_read_tokens,
  coalesce(sum(cached_write_tokens), 0)::float8 AS cached_write_tokens,
  coalesce(sum(total_tokens), 0)::float8 AS total_tokens,
  coalesce(sum(prompt_tokens), 0)::float8 AS prompt_tokens,
  coalesce(sum(reported_total_tokens), 0)::float8 AS reported_total_tokens,
  coalesce(sum(total_tokens) FILTER (WHERE cost_state = 'paid'), 0)::float8 AS paid_tokens,
  coalesce(sum(total_tokens) FILTER (WHERE cost_state = 'zero'), 0)::float8 AS zero_cost_tokens,
  coalesce(sum(total_tokens) FILTER (WHERE cost_state = 'unreported'), 0)::float8
    AS unreported_cost_tokens,
  count(*) FILTER (WHERE partial AND total_tokens IS NOT NULL)::int AS partial_turns`;

export interface TokenSumRow {
  input_tokens: number;
  output_tokens: number;
  thought_tokens: number;
  cached_read_tokens: number;
  cached_write_tokens: number;
  total_tokens: number;
  prompt_tokens: number;
  reported_total_tokens: number;
  paid_tokens: number;
  zero_cost_tokens: number;
  unreported_cost_tokens: number;
  partial_turns: number;
}

export function tokenTotals(row: TokenSumRow | undefined): TokenTotals {
  return {
    inputTokens: Number(row?.input_tokens ?? 0),
    outputTokens: Number(row?.output_tokens ?? 0),
    thoughtTokens: Number(row?.thought_tokens ?? 0),
    cachedReadTokens: Number(row?.cached_read_tokens ?? 0),
    cachedWriteTokens: Number(row?.cached_write_tokens ?? 0),
    totalTokens: Number(row?.total_tokens ?? 0),
    promptTokens: Number(row?.prompt_tokens ?? 0),
    reportedTotalTokens: Number(row?.reported_total_tokens ?? 0),
    paidTokens: Number(row?.paid_tokens ?? 0),
    zeroCostTokens: Number(row?.zero_cost_tokens ?? 0),
    unreportedCostTokens: Number(row?.unreported_cost_tokens ?? 0),
    partialTurns: Number(row?.partial_turns ?? 0),
  };
}

/** Adds up `{ key, currency, amount }` rows into one per-currency record per key. */
export function costsByKey<K>(
  rows: Array<{ key: K; currency: string; amount: unknown }>,
  keyOf: (key: K) => string = String,
): Map<string, Record<string, number>> {
  const byKey = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const costs = byKey.get(keyOf(row.key)) ?? {};
    costs[row.currency] = (costs[row.currency] ?? 0) + Number(row.amount);
    byKey.set(keyOf(row.key), costs);
  }
  return byKey;
}

export const limitSchema = (fallback: number, max: number) =>
  z.preprocess(
    (value) => (value === "" || value === undefined ? undefined : Number(value)),
    z.number().int().min(1).max(max).default(fallback),
  );
