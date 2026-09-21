import pg from "pg";

/** The slice of a pg Pool the routes use, so tests can hand in a stub. */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
}

export type Db = pg.Pool;

export function createDb(connectionString: string, options: pg.PoolConfig = {}): Db {
  const pool = new pg.Pool({ connectionString, max: 10, ...options });
  // An idle client dropping (the database restarting) must not take the process down
  pool.on("error", (error) => {
    console.error("[db] idle client error:", error.message);
  });
  return pool;
}
