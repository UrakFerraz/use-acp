import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import type { Queryable } from "./db.ts";

const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

async function request(db: Queryable, path: string, init?: RequestInit) {
  const server = createApp(db).listen(0, "127.0.0.1");
  closers.push(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}${path}`, init);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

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
    });
  });

  test("rejects a bad port", () => {
    expect(() => loadConfig({ OBSERVABILITY_DATABASE_URL: "postgresql://x", PORT: "abc" })).toThrow(
      /PORT/,
    );
  });
});
