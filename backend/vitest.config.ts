import path from "node:path";
import { defineConfig } from "vitest/config";

// The database tests are gated on OBSERVABILITY_DATABASE_URL; pick it up from the repo's local
// env file the way `pnpm dev` does, and skip quietly when there is none.
try {
  process.loadEnvFile(path.resolve(import.meta.dirname, "../.env.local"));
} catch {}

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Every database test file migrates a schema of its own, and migrations queue on one advisory
    // lock (db/migrate.ts), so with the files running in parallel a setup can wait well past
    // vitest's 10s default
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
