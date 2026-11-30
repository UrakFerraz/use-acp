import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { migrate } from "./db/migrate.ts";
import { createDb } from "./db.ts";
import { sweepStaleClaims } from "./routes/kanban.ts";
import { markOffline } from "./routes/newio/daemon.ts";

const config = loadConfig();
const db = createDb(config.databaseUrl);

// Fail at startup, with the reason, rather than serve requests the schema cannot answer
try {
  const applied = await migrate(db);
  if (applied.length) console.log(`[db] applied migrations: ${applied.join(", ")}`);
} catch (error) {
  console.error(`[db] ${(error as Error).message}`);
  await db.end().catch(() => {});
  process.exit(1);
}

// No connector is attached to a backend that just started: agents it showed as running aren't
await markOffline(db).catch((error: Error) => {
  console.error(`[newio] could not reset agent states: ${error.message}`);
});

const server = createApp(db).listen(config.port, config.host, () => {
  console.log(`[api] listening on http://${config.host}:${config.port}`);
});

// Ends kanban cards whose worker went silent (rebooted, killed). It starts only once the backend
// has been up for longer than the stale limit: after a restart (`--watch` reloads too) every
// worker's last call looks old until its loop has had a chance to call again.
const SWEEP_EVERY_MS = 15_000;
let sweepTimer: NodeJS.Timeout | undefined;
const sweepStart = setTimeout(() => {
  const sweep = () =>
    sweepStaleClaims(db, config.kanbanWorkerStaleMs).then(
      (ended) => {
        for (const card of ended) {
          console.log(
            `[kanban] ${card.claimed_by} went silent: "${card.title}" is ${card.run_state}`,
          );
        }
      },
      (error: Error) => console.error(`[kanban] stale-claim sweep failed: ${error.message}`),
    );
  void sweep();
  sweepTimer = setInterval(sweep, SWEEP_EVERY_MS);
}, config.kanbanWorkerStaleMs);

let closing = false;
function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`[api] ${signal}, shutting down`);
  clearTimeout(sweepStart);
  clearInterval(sweepTimer);
  server.close(() => {
    db.end().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
  // Keep-alive connections would hold close() open indefinitely, and Newio's event streams
  // never end by themselves: their clients reconnect and replay from their cursor
  server.closeAllConnections();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
