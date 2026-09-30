import type { FiltersResponse } from "../contract.ts";
import type { Queryable } from "../db.ts";

// Fixed column names, never from the request
async function distinct(db: Queryable, column: string): Promise<string[]> {
  const result = await db.query(
    `SELECT DISTINCT ${column} AS value FROM observability_events
      WHERE ${column} IS NOT NULL ORDER BY ${column}`,
  );
  return (result.rows as Array<{ value: string }>).map((row) => row.value);
}

/** What the dashboard's dropdowns offer: every value of each dimension that has ever reported. */
export async function filterOptions(db: Queryable): Promise<FiltersResponse> {
  const agents = await db.query(
    `SELECT agent_id AS id, max(agent_name) AS name
       FROM observability_events GROUP BY agent_id ORDER BY agent_id`,
  );
  return {
    agents: agents.rows as FiltersResponse["agents"],
    models: await distinct(db, "model"),
    harnesses: await distinct(db, "harness"),
    vendors: await distinct(db, "vendor"),
    efforts: await distinct(db, "effort"),
  };
}
