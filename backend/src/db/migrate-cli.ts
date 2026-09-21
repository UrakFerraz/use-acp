import { loadConfig } from "../config.ts";
import { createDb } from "../db.ts";
import { migrate } from "./migrate.ts";

const db = createDb(loadConfig().databaseUrl);
try {
  const applied = await migrate(db);
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Nothing to apply");
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await db.end();
}
