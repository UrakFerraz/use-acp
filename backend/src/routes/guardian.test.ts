import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { createApp } from "../app.ts";
import { migrate } from "../db/migrate.ts";
import { createTestSchema, DATABASE_URL } from "../db/test-db.ts";
import type { Db, Queryable } from "../db.ts";
import {
  DEFAULT_GUARDIAN_SETTINGS,
  type GuardianSettings,
  type HubGuardianReport,
} from "../guardian/contract.ts";
import { getGuardianSettings, saveGuardianSettings } from "../queries/guardian.ts";

// biome-ignore lint/suspicious/noExplicitAny: free-form JSON in a test
type Json = any;

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

/** A hub's guardian, as far as the backend can tell: its HTTP answers, and what it was sent */
async function fakeHub(own: Partial<GuardianSettings> = {}) {
  const calls: Array<{ route: string; body: Json; type: string | undefined }> = [];
  let settings: GuardianSettings = { ...DEFAULT_GUARDIAN_SETTINGS, ...own };
  let action = { status: 200, body: { ok: true } as Json };
  const report = (): HubGuardianReport => ({
    supported: true,
    settings,
    scannedAt: 1,
    scanMs: 2,
    intervalMs: 60_000,
    guarded: [],
    processes: [],
    flagged: [],
    events: [],
  });
  const port = await listen(
    createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : undefined;
      const route = `${req.method} ${req.url}`;
      calls.push({ route, body, type: req.headers["content-type"] });
      const send = (status: number, value: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (route === "GET /guardian" || route === "POST /guardian/scan") send(200, report());
      else if (route === "PUT /guardian/settings") {
        settings = { ...settings, ...body };
        send(200, report());
      } else send(action.status, action.body);
    }),
  );
  return {
    port,
    calls,
    routes: () => calls.map((c) => c.route),
    /** It restarted: back to what it starts with */
    restart: () => {
      settings = { ...DEFAULT_GUARDIAN_SETTINGS, ...own };
    },
    answerActions: (status: number, body: Json) => {
      action = { status, body };
    },
  };
}

/** A port nothing listens on: a hub that isn't running */
async function deadPort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  servers.splice(servers.indexOf(server), 1);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** guardian_settings, in memory: the two queries the router makes */
function settingsDb() {
  let row: Json = null;
  const db: Queryable = {
    async query(text, values = []) {
      if (text.startsWith("SELECT")) return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      if (text.startsWith("INSERT INTO guardian_settings")) {
        const [enabled, memory, minAge, autoKill] = values;
        row = {
          enabled,
          memory_limit_bytes: String(memory),
          min_age_ms: String(minAge),
          auto_kill: autoKill,
        };
        return { rows: [row], rowCount: 1 };
      }
      throw new Error(`unexpected query: ${text}`);
    },
  };
  return db;
}

async function backend(hubPorts: number[], db: Queryable = settingsDb()) {
  const port = await listen(
    createServer(createApp(db, { guardian: { hubPorts, timeoutMs: 1000 } })),
  );
  return async (path: string, init: { method?: string; body?: unknown } = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method: init.method ?? "GET",
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    return { status: res.status, body: (await res.json()) as Json };
  };
}

describe("GET /api/guardian", () => {
  test("puts every hub's report together; a hub that isn't running is offline", async () => {
    const a = await fakeHub({ memoryLimitBytes: 100 * 1024 ** 2 });
    const b = await fakeHub({ memoryLimitBytes: 100 * 1024 ** 2 });
    const dead = await deadPort();
    const api = await backend([a.port, dead, b.port]);

    const { status, body } = await api("/guardian");
    expect(status).toBe(200);
    expect(body.hubs.map((h: Json) => [h.port, h.online])).toEqual([
      [a.port, true],
      [dead, false],
      [b.port, true],
    ]);
    expect(body.hubs[1].error).toBe("not running");
    expect(body.hubs[0].report.supported).toBe(true);
    // Nothing saved yet: the settings shown are the ones the hubs run, and nothing is pushed
    expect(body.saved).toBe(false);
    expect(body.settings.memoryLimitBytes).toBe(100 * 1024 ** 2);
    expect([...a.routes(), ...b.routes()]).toEqual(["GET /guardian", "GET /guardian"]);
  });

  test("a hub from before the guardian is offline, with what to do about it", async () => {
    const old = await listen(
      createServer((_req, res) => {
        res.writeHead(426);
        res.end("ACP hub: connect with a WebSocket, or GET /status\n");
      }),
    );
    const { body } = await (await backend([old]))("/guardian");
    expect(body.hubs).toEqual([{ port: old, online: false, error: "has no guardian: restart it" }]);
    expect(body.settings).toEqual(DEFAULT_GUARDIAN_SETTINGS);
  });

  test("POST /guardian/scan makes every hub scan now", async () => {
    const a = await fakeHub();
    const { status } = await (await backend([a.port]))("/guardian/scan", { method: "POST" });
    expect(status).toBe(200);
    expect(a.routes()).toEqual(["POST /guardian/scan"]);
  });
});

describe("PUT /api/guardian/settings", () => {
  test("saves the change over what was saved, and sets every hub to it", async () => {
    const a = await fakeHub();
    const b = await fakeHub();
    const db = settingsDb();
    const api = await backend([a.port, b.port], db);

    const { status, body } = await api("/guardian/settings", {
      method: "PUT",
      body: { autoKill: true },
    });
    expect(status).toBe(200);
    const expected = { ...DEFAULT_GUARDIAN_SETTINGS, autoKill: true };
    expect(body.saved).toBe(true);
    expect(body.settings).toEqual(expected);
    expect(await getGuardianSettings(db)).toEqual(expected);
    for (const hub of [a, b]) {
      expect(hub.calls.at(-1)).toEqual({
        route: "PUT /guardian/settings",
        body: expected,
        type: "application/json",
      });
      expect(body.hubs.find((h: Json) => h.port === hub.port).report.settings).toEqual(expected);
    }

    // A later change keeps the earlier one
    await api("/guardian/settings", { method: "PUT", body: { minAgeMs: 60_000 } });
    expect(await getGuardianSettings(db)).toEqual({ ...expected, minAgeMs: 60_000 });
  });

  test("before anything is saved, a change keeps what the hubs run for the other settings", async () => {
    const a = await fakeHub({ minAgeMs: 0, memoryLimitBytes: 1024 ** 2 });
    const db = settingsDb();
    const api = await backend([a.port], db);
    const { body } = await api("/guardian/settings", {
      method: "PUT",
      body: { memoryLimitBytes: 2 * 1024 ** 3 },
    });
    const expected = { ...DEFAULT_GUARDIAN_SETTINGS, minAgeMs: 0, memoryLimitBytes: 2 * 1024 ** 3 };
    expect(await getGuardianSettings(db)).toEqual(expected);
    expect(body.settings).toEqual(expected);
  });

  test("a hub that restarted is set again the next time it's asked; the others aren't", async () => {
    const a = await fakeHub();
    const b = await fakeHub();
    const api = await backend([a.port, b.port]);
    await api("/guardian/settings", { method: "PUT", body: { memoryLimitBytes: 1024 } });
    a.calls.length = 0;
    b.calls.length = 0;

    b.restart();
    await api("/guardian");
    expect(a.routes()).toEqual(["GET /guardian"]);
    expect(b.routes()).toEqual(["GET /guardian", "PUT /guardian/settings"]);
    expect(b.calls[1]?.body.memoryLimitBytes).toBe(1024);
  });

  test("a bad change is refused, field by field, and nothing is saved", async () => {
    const db = settingsDb();
    const api = await backend([], db);
    for (const body of [{ autoKill: "yes" }, { memoryLimitBytes: -1 }, { memoryLimit: 5 }]) {
      const { status, body: answer } = await api("/guardian/settings", { method: "PUT", body });
      expect(status).toBe(400);
      expect(answer.error).toBe("invalid_request");
    }
    expect(await getGuardianSettings(db)).toBeNull();
  });
});

describe("kill and interrupt", () => {
  test("go to the hub on that port, and come back with what it answered", async () => {
    const a = await fakeHub();
    const b = await fakeHub();
    const api = await backend([a.port, b.port]);

    b.answerActions(200, { ok: true, pids: [51, 50] });
    expect(
      await api("/guardian/kill", {
        method: "POST",
        body: { port: b.port, pid: 50, startTicks: 123 },
      }),
    ).toEqual({ status: 200, body: { ok: true, pids: [51, 50] } });
    expect(b.calls.at(-1)).toEqual({
      route: "POST /guardian/kill",
      body: { pid: 50, startTicks: 123 },
      type: "application/json",
    });

    b.answerActions(410, { ok: false, reason: "gone" });
    expect(
      await api("/guardian/kill", {
        method: "POST",
        body: { port: b.port, pid: 50, startTicks: 1 },
      }),
    ).toEqual({ status: 410, body: { ok: false, reason: "gone" } });

    b.answerActions(409, { ok: false, reason: "no-turn" });
    const interrupted = await api("/guardian/interrupt", {
      method: "POST",
      body: { port: b.port, connection: "#3" },
    });
    expect(interrupted).toEqual({ status: 409, body: { ok: false, reason: "no-turn" } });
    expect(b.calls.at(-1)?.body).toEqual({ connection: "#3" });
    expect(a.calls).toEqual([]);
  });

  test("never to a port that isn't a guarded hub", async () => {
    const a = await fakeHub();
    const api = await backend([a.port]);
    const { status, body } = await api("/guardian/kill", {
      method: "POST",
      body: { port: 5432, pid: 1, startTicks: 1 },
    });
    expect(status).toBe(404);
    expect(body.message).toMatch(/No guarded hub on port 5432/);
    expect(a.calls).toEqual([]);
  });

  test("a hub that isn't running is a 502; a bad body is a 400", async () => {
    const dead = await deadPort();
    const api = await backend([dead]);
    const unreachable = await api("/guardian/interrupt", {
      method: "POST",
      body: { port: dead, connection: "#1" },
    });
    expect(unreachable.status).toBe(502);
    expect(unreachable.body.message).toBe(`Hub ${dead}: not running`);
    expect(
      (await api("/guardian/kill", { method: "POST", body: { port: dead, pid: "1" } })).status,
    ).toBe(400);
  });
});

describe.skipIf(!DATABASE_URL)("guardian_settings in Postgres", () => {
  let db: Db;
  let drop: () => Promise<void>;
  beforeAll(async () => {
    ({ db, drop } = await createTestSchema());
    await migrate(db);
  });
  afterAll(async () => {
    await drop?.();
  });

  test("none until saved; one row, updated in place, bigint memory intact", async () => {
    expect(await getGuardianSettings(db)).toBeNull();
    const big = { ...DEFAULT_GUARDIAN_SETTINGS, memoryLimitBytes: 64 * 1024 ** 3 };
    expect(await saveGuardianSettings(db, big)).toEqual(big);
    const next = { ...big, autoKill: true, minAgeMs: 90_000 };
    await saveGuardianSettings(db, next);
    expect(await getGuardianSettings(db)).toEqual(next);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM guardian_settings");
    expect(rows[0]).toEqual({ n: 1 });
  });
});
