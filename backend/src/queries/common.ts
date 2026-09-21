import { z } from "zod";

/** `?agentId=` arrives as an empty string; treat it as "not filtering". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

export const filterSchema = z.object({
  from: optional(z.iso.datetime()),
  to: optional(z.iso.datetime()),
  agentId: optional(z.string().min(1).max(100)),
  model: optional(z.string().min(1).max(200)),
  sessionId: optional(z.string().min(1).max(200)),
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

export const limitSchema = (fallback: number, max: number) =>
  z.preprocess(
    (value) => (value === "" || value === undefined ? undefined : Number(value)),
    z.number().int().min(1).max(max).default(fallback),
  );
