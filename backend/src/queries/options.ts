import type { FiltersResponse } from "../contract.ts";
import type { Queryable } from "../db.ts";

/** What the dashboard's dropdowns offer: every agent and model that has ever reported. */
export async function filterOptions(db: Queryable): Promise<FiltersResponse> {
  const agents = await db.query(
    `SELECT agent_id AS id, max(agent_name) AS name
       FROM observability_events GROUP BY agent_id ORDER BY agent_id`,
  );
  const models = await db.query(
    `SELECT DISTINCT model FROM observability_events WHERE model IS NOT NULL ORDER BY model`,
  );
  return {
    agents: agents.rows as FiltersResponse["agents"],
    models: (models.rows as Array<{ model: string }>).map((row) => row.model),
  };
}
