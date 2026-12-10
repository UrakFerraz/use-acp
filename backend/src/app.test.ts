import { describe, expect, test } from "vitest";
import { loadConfig } from "./config.ts";
import type { Queryable } from "./db.ts";
import { request } from "./test-utils.ts";

const healthyDb: Queryable = { query: async () => ({ rows: [{ "?column?": 1 }], rowCount: 1 }) };
const downDb: Queryable = {
  query: async () => {
    throw new Error("connect ECONNREFUSED with SELECT secret");
  },
};

describe("GET /api/health", () => {
  test("reports the database up", async () => {
    const { status, body } = await request(healthyDb, "/api/health");
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: "ok", db: "up" });
    expect(typeof body.latencyMs).toBe("number");
  });

  test("reports the database down with a 503, without leaking the driver error", async () => {
    const { status, body } = await request(downDb, "/api/health");
    expect(status).toBe(503);
    expect(body).toMatchObject({ status: "degraded", db: "down" });
    expect(JSON.stringify(body)).not.toContain("secret");
  });
});

describe("Newio switch", () => {
  test("a deployment without Newio does not serve its routes", async () => {
    const off = await request(healthyDb, "/api/newio/accounts", undefined, { newioEnabled: false });
    expect(off.status).toBe(404);
    expect(off.body.error).toBe("not_found");
  });
});

describe("errors", () => {
  test("an unknown route is a JSON 404", async () => {
    const { status, body } = await request(healthyDb, "/api/nope");
    expect(status).toBe(404);
    expect(body.error).toBe("not_found");
  });

  test("a malformed JSON body is a 400, not a 500", async () => {
    const { status, body } = await request(healthyDb, "/api/health", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    expect(status).toBe(400);
    expect(body.error).toBe("bad_request");
  });
});

describe("loadConfig", () => {
  test("fails fast without a database url", () => {
    expect(() => loadConfig({})).toThrow(/OBSERVABILITY_DATABASE_URL/);
  });

  test("defaults to loopback on 3010", () => {
    expect(loadConfig({ OBSERVABILITY_DATABASE_URL: "postgresql://x" })).toEqual({
      port: 3010,
      host: "127.0.0.1",
      databaseUrl: "postgresql://x",
      kanbanWorkerStaleMs: 60_000,
      factoryRunStaleMs: 60_000,
      guardianHubPorts: [3003, 3005, 3007, 3008, 3009],
      newioEnabled: true,
      fsRoot: null,
      auth: null,
    });
  });

  test("turns Newio off, and refuses a switch that is neither on nor off", () => {
    const env = { OBSERVABILITY_DATABASE_URL: "postgresql://x" };
    expect(loadConfig({ ...env, NEWIO_ENABLED: "false" }).newioEnabled).toBe(false);
    expect(loadConfig({ ...env, NEWIO_ENABLED: "off" }).newioEnabled).toBe(false);
    expect(loadConfig({ ...env, NEWIO_ENABLED: "1" }).newioEnabled).toBe(true);
    expect(() => loadConfig({ ...env, NEWIO_ENABLED: "maybe" })).toThrow(/NEWIO_ENABLED/);
  });

  test("reads the folder picker's root, and refuses a relative one", () => {
    const env = { OBSERVABILITY_DATABASE_URL: "postgresql://x" };
    expect(loadConfig({ ...env, FS_ROOT: "/workspaces/" }).fsRoot).toBe("/workspaces");
    expect(() => loadConfig({ ...env, FS_ROOT: "workspaces" })).toThrow(/FS_ROOT/);
  });

  test("reads the guardian's hub ports, and refuses anything but ports", () => {
    const env = { OBSERVABILITY_DATABASE_URL: "postgresql://x" };
    expect(loadConfig({ ...env, GUARDIAN_HUB_PORTS: "3003, 3009" }).guardianHubPorts).toEqual([
      3003, 3009,
    ]);
    expect(loadConfig({ ...env, GUARDIAN_HUB_PORTS: "" }).guardianHubPorts).toEqual([]);
    expect(() => loadConfig({ ...env, GUARDIAN_HUB_PORTS: "3003,hub" })).toThrow(
      /GUARDIAN_HUB_PORTS/,
    );
  });

  test("reads the kanban worker stale limit, and refuses one too short to be safe", () => {
    const env = { OBSERVABILITY_DATABASE_URL: "postgresql://x" };
    expect(loadConfig({ ...env, KANBAN_WORKER_STALE_MS: "120000" }).kanbanWorkerStaleMs).toBe(
      120_000,
    );
    expect(() => loadConfig({ ...env, KANBAN_WORKER_STALE_MS: "2000" })).toThrow(
      /KANBAN_WORKER_STALE_MS/,
    );
  });

  test("reads the factory run stale limit, and refuses one too short to be safe", () => {
    const env = { OBSERVABILITY_DATABASE_URL: "postgresql://x" };
    expect(loadConfig({ ...env, FACTORY_RUN_STALE_MS: "90000" }).factoryRunStaleMs).toBe(90_000);
    expect(() => loadConfig({ ...env, FACTORY_RUN_STALE_MS: "5000" })).toThrow(
      /FACTORY_RUN_STALE_MS/,
    );
  });

  test("rejects a bad port", () => {
    expect(() => loadConfig({ OBSERVABILITY_DATABASE_URL: "postgresql://x", PORT: "abc" })).toThrow(
      /PORT/,
    );
  });
});
