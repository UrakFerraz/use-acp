import path from "node:path";
import { isPasswordHash } from "./auth/password.ts";
import type { AuthConfig } from "./routes/auth.ts";

export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  /** How long a kanban worker may go without calling before the cards it holds are ended */
  kanbanWorkerStaleMs: number;
  /** How long a running factory run may go without any ingest before it is failed */
  factoryRunStaleMs: number;
  /** The hubs whose process guardians /api/guardian puts together, by port */
  guardianHubPorts: number[];
  /** Whether Newio's routes are served; a deployment without Newio turns them off */
  newioEnabled: boolean;
  /** The one folder the folder picker may show, with everything under it; null: the whole machine */
  fsRoot: string | null;
  /** The login (AUTH_PASSWORD_HASH and the rest); null: no login, as on a developer's own machine */
  auth: AuthConfig | null;
}

/** Every hub in demo/lib/agents.ts: the agents' (3003, 3005, 3007) and Agents Teams' and the factory's */
const DEFAULT_GUARDIAN_HUB_PORTS = "3003,3005,3007,3008,3009";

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

  // The worker calls every 2 s; a minute of silence is 30 missed calls
  const kanbanWorkerStaleMs = Number(env.KANBAN_WORKER_STALE_MS ?? 60_000);
  if (!Number.isFinite(kanbanWorkerStaleMs) || kanbanWorkerStaleMs < 10_000) {
    throw new Error(
      `KANBAN_WORKER_STALE_MS must be a number of milliseconds, at least 10000, got "${env.KANBAN_WORKER_STALE_MS}"`,
    );
  }

  // The factory's tracer re-sends a running run every 15 s; a minute of silence is 4 missed beats
  const factoryRunStaleMs = Number(env.FACTORY_RUN_STALE_MS ?? 60_000);
  if (!Number.isFinite(factoryRunStaleMs) || factoryRunStaleMs < 10_000) {
    throw new Error(
      `FACTORY_RUN_STALE_MS must be a number of milliseconds, at least 10000, got "${env.FACTORY_RUN_STALE_MS}"`,
    );
  }

  const guardianHubPorts = (env.GUARDIAN_HUB_PORTS ?? DEFAULT_GUARDIAN_HUB_PORTS)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map(Number);
  if (guardianHubPorts.some((p) => !Number.isInteger(p) || p <= 0 || p > 65535)) {
    throw new Error(
      `GUARDIAN_HUB_PORTS must be ports separated by commas, got "${env.GUARDIAN_HUB_PORTS}"`,
    );
  }

  const newioEnabled = parseSwitch(env.NEWIO_ENABLED, true);
  if (newioEnabled === undefined) {
    throw new Error(`NEWIO_ENABLED must be true or false, got "${env.NEWIO_ENABLED}"`);
  }

  const fsRoot = env.FS_ROOT?.trim() || null;
  if (fsRoot !== null && !path.isAbsolute(fsRoot)) {
    throw new Error(`FS_ROOT must be an absolute path, got "${env.FS_ROOT}"`);
  }

  const auth = loadAuth(env);

  // Loopback by default: the Vite dev server proxies to it, nothing else should reach it.
  return {
    port,
    host: env.HOST ?? "127.0.0.1",
    databaseUrl,
    kanbanWorkerStaleMs,
    factoryRunStaleMs,
    guardianHubPorts,
    newioEnabled,
    fsRoot: fsRoot === null ? null : path.resolve(fsRoot),
    auth,
  };
}

/** The login, on when AUTH_PASSWORD_HASH is set; then the rest of it must be right too */
function loadAuth(env: NodeJS.ProcessEnv): AuthConfig | null {
  const passwordHash = env.AUTH_PASSWORD_HASH?.trim();
  if (!passwordHash) return null;
  if (!isPasswordHash(passwordHash)) {
    throw new Error(
      "AUTH_PASSWORD_HASH is not a password hash: make one with `node scripts/hash-password.ts`",
    );
  }
  const user = env.AUTH_USER?.trim();
  if (!user) throw new Error("AUTH_USER must be set with AUTH_PASSWORD_HASH");
  const secret = env.SESSION_SECRET ?? "";
  if (secret.length < 32) {
    throw new Error(
      "SESSION_SECRET must be at least 32 characters with AUTH_PASSWORD_HASH (`openssl rand -base64 48`)",
    );
  }
  const sessionDays = Number(env.AUTH_SESSION_DAYS ?? 7);
  if (!Number.isFinite(sessionDays) || sessionDays <= 0 || sessionDays > 90) {
    throw new Error(`AUTH_SESSION_DAYS must be between 1 and 90, got "${env.AUTH_SESSION_DAYS}"`);
  }
  const secureCookie = parseSwitch(env.AUTH_COOKIE_SECURE, true);
  if (secureCookie === undefined) {
    throw new Error(`AUTH_COOKIE_SECURE must be true or false, got "${env.AUTH_COOKIE_SECURE}"`);
  }
  return { user, passwordHash, secret, sessionDays, secureCookie };
}

/** An on/off variable: unset is the fallback, anything that is not clearly on or off is undefined */
function parseSwitch(value: string | undefined, fallback: boolean): boolean | undefined {
  if (value === undefined || value.trim() === "") return fallback;
  const v = value.trim().toLowerCase();
  if (["1", "true", "on", "yes"].includes(v)) return true;
  if (["0", "false", "off", "no"].includes(v)) return false;
  return undefined;
}
