export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
}

/** Reads the environment once, at startup, so a bad setup fails before anything listens. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.OBSERVABILITY_DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "OBSERVABILITY_DATABASE_URL is not set. See .env.example.local, and run `pnpm db:up` for the database.",
    );
  }

  const port = Number(env.PORT ?? 3010);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer between 0 and 65535, got "${env.PORT}"`);
  }

  // Loopback by default: the Vite dev server proxies to it, nothing else should reach it.
  return { port, host: env.HOST ?? "127.0.0.1", databaseUrl };
}
