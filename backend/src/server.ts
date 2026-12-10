import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { migrate } from "./db/migrate.ts";
import { createDb } from "./db.ts";
import { sweepStaleRuns } from "./queries/factory.ts";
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
if (config.newioEnabled) {
  await markOffline(db).catch((error: Error) => {
    console.error(`[newio] could not reset agent states: ${error.message}`);
  });
}

const server = createApp(db, {
  guardian: { hubPorts: config.guardianHubPorts },
  newioEnabled: config.newioEnabled,
  fsRoot: config.fsRoot,
  auth: config.auth,
}).listen(config.port, config.host, () => {
  console.log(`[api] listening on http://${config.host}:${config.port}`);
});

// Background sweeps. Each starts only once the backend has been up for longer than its stale
// limit: after a restart (`--watch` reloads too) every heartbeat looks old until its sender has had
// a chance to call again.
const SWEEP_EVERY_MS = 15_000;
const sweepTimers: NodeJS.Timeout[] = [];
function sweepEvery(afterMs: number, sweep: () => Promise<void>) {
  sweepTimers.push(
    setTimeout(() => {
      void sweep();
      sweepTimers.push(setInterval(sweep, SWEEP_EVERY_MS));
    }, afterMs),
  );
}

// Ends kanban cards whose worker went silent (rebooted, killed).
sweepEvery(config.kanbanWorkerStaleMs, () =>
  sweepStaleClaims(db, config.kanbanWorkerStaleMs).then(
    (ended) => {
      for (const card of ended) {
        console.log(
          `[kanban] ${card.claimed_by} went silent: "${card.title}" is ${card.run_state}`,
        );
      }
    },
    (error: Error) => console.error(`[kanban] stale-claim sweep failed: ${error.message}`),
  ),
);

// Fails factory runs whose process went silent: only that process ever ends a run.
sweepEvery(config.factoryRunStaleMs, () =>
  sweepStaleRuns(db, config.factoryRunStaleMs).then(
    (ended) => {
      for (const run of ended) {
        console.log(
          `[factory] ${run.adwId} went silent (last seen ${run.lastSeen ?? "never"}): run failed`,
        );
      }
    },
    (error: Error) => console.error(`[factory] stale-run sweep failed: ${error.message}`),
  ),
);

let closing = false;
function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`[api] ${signal}, shutting down`);
  for (const timer of sweepTimers) clearTimeout(timer);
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
