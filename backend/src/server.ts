import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createDb } from "./db.ts";

const config = loadConfig();
const db = createDb(config.databaseUrl);
const server = createApp(db).listen(config.port, config.host, () => {
  console.log(`[api] listening on http://${config.host}:${config.port}`);
});

let closing = false;
function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`[api] ${signal}, shutting down`);
  server.close(() => {
    db.end().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
  // Keep-alive connections would hold close() open indefinitely
  server.closeIdleConnections();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
