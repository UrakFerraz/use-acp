import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { WebSocket } from "ws";
import { AWAIT_TURN_METHOD, HUB_META_KEY } from "./hub-core.ts";
import { describePortHolder } from "./port-holder.ts";
import { type RunningHub, startHub } from "./server.ts";

// biome-ignore lint/suspicious/noExplicitAny: free-form JSON-RPC in a test client
type Msg = any;

const FAKE_AGENT = path.join(import.meta.dirname, "testing", "fake-agent.ts");

/** A bare JSON-RPC client over a real WebSocket: a stand-in for the page. */
class Page {
  ws: WebSocket;
  notifications: Msg[] = [];
  requests: Msg[] = [];
  #nextId = 0;
  #waiting = new Map<number, (message: Msg) => void>();
  closed: Promise<void>;
  #open: Promise<void>;

  constructor(port: number, clientId: string | null, path = "/message") {
    this.ws = new WebSocket(
      `ws://127.0.0.1:${port}${path}`,
      clientId ? [`acp.client.${clientId}`] : [],
    );
    this.#open = new Promise<void>((resolve, reject) => {
      this.ws.once("open", () => resolve());
      this.ws.once("error", reject);
    });
    this.closed = new Promise((resolve) => this.ws.on("close", () => resolve()));
    this.ws.on("message", (data) => {
      const message = JSON.parse(data.toString());
      if (message.method && message.id !== undefined) this.requests.push(message);
      else if (message.method) this.notifications.push(message);
      else this.#waiting.get(message.id)?.(message);
    });
  }
  opened() {
    return this.#open;
  }
  call(method: string, params: Msg = {}): Promise<Msg> {
    const id = this.#nextId++;
    return new Promise((resolve) => {
      this.#waiting.set(id, resolve);
      this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }
  notify(method: string, params: Msg = {}) {
    this.ws.send(JSON.stringify({ jsonrpc: "2.0", method, params }));
  }
  respond(id: number | string, result: Msg) {
    this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, result }));
  }
  text(sessionId: string) {
    return this.notifications
      .filter((n) => n.method === "session/update" && n.params.sessionId === sessionId)
      .map((n) => n.params.update.content?.text ?? "")
      .join("");
  }
  close() {
    this.ws.close();
    return this.closed;
  }
}

const until = async (check: () => boolean, what: string, ms = 5000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

let hub: RunningHub;
const status = async () =>
  (await (await fetch(`http://127.0.0.1:${hub.port}/status`)).json()) as Msg;

beforeEach(async () => {
  hub = await startHub({
    port: 0,
    host: "127.0.0.1",
    command: [process.execPath, FAKE_AGENT],
    idleTtlMs: 60_000,
    quiet: true,
  });
});
afterEach(async () => {
  await hub.close();
});

async function ready(page: Page) {
  await page.opened();
  return page.call("initialize", { protocolVersion: 1 });
}

describe("a page reloaded in the middle of a turn", () => {
  test("keeps its agent, replays the session, and still gets the rest of the turn and its outcome", async () => {
    const first = new Page(hub.port, "tab-1");
    const init = await ready(first);
    const agentPid = init.result._meta.pid as number;
    const { sessionId } = (await first.call("session/new", { cwd: "/w", mcpServers: [] })).result;

    // A turn of six chunks that stops after two until released; the page "reloads" while it waits
    void first.call("session/prompt", { sessionId, prompt: [{ type: "text", text: "hold" }] });
    await until(() => first.notifications.length >= 2, "the first chunks");
    await first.close();

    const during = await status();
    expect(during.clients).toHaveLength(1);
    expect(during.clients[0]).toMatchObject({ attached: false, pid: expect.any(Number) });
    expect(during.clients[0].sessions[0].turn).toBeTruthy();
    expect(alive(agentPid)).toBe(true);

    // The reloaded page: same client id, a new socket whose request ids start over
    const second = new Page(hub.port, "tab-1");
    const again = await ready(second);
    expect(again.result._meta.pid).toBe(agentPid);
    const load = await second.call("session/load", { sessionId, cwd: "/w", mcpServers: [] });
    expect(load.result._meta[HUB_META_KEY].turn).toMatchObject({ inFlight: true });

    const waiting = second.call(AWAIT_TURN_METHOD, { sessionId });
    second.notify("_test/release");
    const outcome = await waiting;
    expect(outcome.result).toMatchObject({
      turn: true,
      stopReason: "end_turn",
      usage: { totalTokens: 7 },
    });

    // The user's prompt, then every chunk once and in order, whether replayed or streamed live;
    // and the agent was never asked to load a session it was in the middle of
    expect(second.text(sessionId)).toBe("holdchunk1 chunk2 chunk3 chunk4 chunk5 chunk6 ");
    expect(second.text(sessionId)).not.toContain("LOADED-BY-AGENT");
    expect((await status()).clients[0].pid).toBe(agentPid);
    await second.close();
  });

  test("a turn that ends while no page is attached is still handed over", async () => {
    const first = new Page(hub.port, "tab-2");
    await ready(first);
    const { sessionId } = (await first.call("session/new", { cwd: "/w", mcpServers: [] })).result;
    void first.call("session/prompt", { sessionId, prompt: [{ type: "text", text: "hold" }] });
    await until(() => first.notifications.length >= 2, "the first chunks");
    await first.close();

    // A page attaches only to let the agent go on, and leaves before the turn ends
    const releaser = new Page(hub.port, "tab-2");
    await ready(releaser);
    releaser.notify("_test/release");
    await releaser.close();
    for (let i = 0; i < 200; i++) {
      const turn = (await status()).clients[0]?.sessions[0]?.turn;
      if (turn?.finished) break;
      await sleep(25);
    }
    expect((await status()).clients[0]?.sessions[0]?.turn).toMatchObject({ finished: true });

    const second = new Page(hub.port, "tab-2");
    await ready(second);
    const load = await second.call("session/load", { sessionId });
    expect(load.result._meta[HUB_META_KEY].turn).toMatchObject({ inFlight: false });
    expect(second.text(sessionId)).toBe("holdchunk1 chunk2 chunk3 chunk4 chunk5 chunk6 ");
    const outcome = await second.call(AWAIT_TURN_METHOD, { sessionId });
    expect(outcome.result).toMatchObject({ turn: true, stopReason: "end_turn" });
    await second.close();
  });

  test("a permission the old page never answered is put to the new one, and the turn finishes", async () => {
    const first = new Page(hub.port, "tab-3");
    await ready(first);
    const { sessionId } = (await first.call("session/new", { cwd: "/w", mcpServers: [] })).result;
    void first.call("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "permission" }],
    });
    await until(() => first.requests.length === 1, "the permission request");
    await first.close();

    const second = new Page(hub.port, "tab-3");
    await ready(second);
    await second.call("session/load", { sessionId });
    await until(() => second.requests.length === 1, "the request, again");
    expect(second.requests[0].method).toBe("session/request_permission");

    const waiting = second.call(AWAIT_TURN_METHOD, { sessionId });
    second.respond(second.requests[0].id, { outcome: { outcome: "selected", optionId: "allow" } });
    expect((await waiting).result).toMatchObject({ turn: true, stopReason: "end_turn" });
    expect(second.text(sessionId)).toContain("granted:allow");
    await second.close();
  });
});

describe("process lifetime", () => {
  test("a socket with no client id gets an agent of its own that dies with it", async () => {
    const page = new Page(hub.port, null);
    const init = await ready(page);
    const pid = init.result._meta.pid as number;
    expect((await status()).ephemeralConnections).toBe(1);
    expect((await status()).clients).toEqual([]);

    await page.close();
    await until(() => !alive(pid), "the agent to exit");
    expect((await status()).ephemeralConnections).toBe(0);
  });

  test("different client ids are different agents", async () => {
    const a = new Page(hub.port, "a");
    const b = new Page(hub.port, "b");
    const pidA = (await ready(a)).result._meta.pid;
    const pidB = (await ready(b)).result._meta.pid;
    expect(pidA).not.toBe(pidB);
    await Promise.all([a.close(), b.close()]);
  });

  test("an agent that dies closes the page's socket and is replaced on the next connection", async () => {
    const page = new Page(hub.port, "tab-4");
    const pid = (await ready(page)).result._meta.pid as number;
    process.kill(pid, "SIGKILL");
    await page.closed;
    await sleep(100);
    expect((await status()).clients).toEqual([]);

    const next = new Page(hub.port, "tab-4");
    const fresh = (await ready(next)).result._meta.pid;
    expect(fresh).not.toBe(pid);
    await next.close();
  });

  test("shutting the hub down stops the agents", async () => {
    const page = new Page(hub.port, "tab-5");
    const pid = (await ready(page)).result._meta.pid as number;
    await hub.close();
    expect(alive(pid)).toBe(false);
    // afterEach closes it again; closing twice is harmless
  });

  test("a second hub on the same port is refused cleanly, and the first one is identified", async () => {
    const command = [process.execPath, FAKE_AGENT];
    await expect(
      startHub({ port: hub.port, host: "127.0.0.1", command, quiet: true }),
    ).rejects.toMatchObject({ code: "EADDRINUSE" });
    // The running hub is untouched, and says what it serves
    expect(await describePortHolder(hub.port)).toEqual(command);
    const page = new Page(hub.port, null);
    expect((await ready(page)).result).toBeDefined();
    page.ws.close();
  });

  test("a port nothing listens on has no holder", async () => {
    const port = hub.port;
    await hub.close();
    expect(await describePortHolder(port)).toBeNull();
    hub = await startHub({
      port: 0,
      host: "127.0.0.1",
      command: [process.execPath, FAKE_AGENT],
      quiet: true,
    });
  });

  test("/status lists the connections tagged ?guard=, with their agents' pids", async () => {
    const member = new Page(hub.port, null, "/message?guard=software-factory&label=builder");
    const plain = new Page(hub.port, null);
    const pid = (await ready(member)).result._meta.pid as number;
    await ready(plain);
    expect((await status()).guarded).toEqual([
      expect.objectContaining({ origin: "software-factory", label: "builder", pid }),
    ]);
    await Promise.all([member.close(), plain.close()]);
    await until(() => !alive(pid), "the member's agent to exit");
    expect((await status()).guarded).toEqual([]);
  });

  test("/status describes the hub, and anything else asks for a WebSocket", async () => {
    const body = await status();
    expect(body).toMatchObject({ clients: [], ephemeralConnections: 0 });
    expect((await fetch(`http://127.0.0.1:${hub.port}/`)).status).toBe(426);
  });
});

describe("the process guardian", () => {
  // Everything counts: no minimum age, no memory limit, so a sleeping child is flagged at once
  const watchAll = { settings: { minAgeMs: 0, memoryLimitBytes: 0 }, intervalMs: 3_600_000 };
  const guardian = async (method = "GET", path = "/guardian") =>
    (await (await fetch(`http://127.0.0.1:${hub.port}${path}`, { method })).json()) as Msg;

  /** A change to the guardian, as the backend sends it: JSON, no CORS */
  const send = async (path: string, body: unknown, method = "POST", type = "application/json") => {
    const response = await fetch(`http://127.0.0.1:${hub.port}${path}`, {
      method,
      headers: { "content-type": type },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Msg };
  };

  async function spawnUnder(page: Page, text: "spawn" | "spawn-tree" = "spawn") {
    await ready(page);
    const { result } = await page.call("session/new", { cwd: "/", mcpServers: [] });
    await page.call("session/prompt", {
      sessionId: result.sessionId,
      prompt: [{ type: "text", text }],
    });
    return Number(/spawned:(\d+)/.exec(page.text(result.sessionId))?.[1]);
  }

  beforeEach(async () => {
    await hub.close();
    hub = await startHub({
      port: 0,
      host: "127.0.0.1",
      command: [process.execPath, FAKE_AGENT],
      quiet: true,
      guardian: watchAll,
    });
  });

  test.skipIf(process.platform !== "linux")(
    "a guarded agent's child is listed and flagged; an unguarded one's never appears",
    async () => {
      const member = new Page(hub.port, null, "/message?guard=agents-teams&label=geo");
      const plain = new Page(hub.port, null);
      const guardedPid = await spawnUnder(member);
      const plainPid = await spawnUnder(plain);
      expect(guardedPid).toBeGreaterThan(0);

      const report = await guardian("POST", "/guardian/scan");
      expect(report.supported).toBe(true);
      expect(report.processes.map((p: Msg) => p.pid)).toEqual([guardedPid]);
      expect(report.flagged).toEqual([
        expect.objectContaining({
          pid: guardedPid,
          command: "sleep 300",
          owner: { origin: "agents-teams", label: "geo", connection: "#1" },
          reasons: ["hog"],
        }),
      ]);
      expect(report.events).toMatchObject([{ kind: "flagged", pid: guardedPid }]);
      expect(JSON.stringify(report)).not.toContain(`"pid":${plainPid},`);

      // GET is the last scan, without scanning again
      expect((await guardian()).scannedAt).toBe(report.scannedAt);
      await Promise.all([member.close(), plain.close()]);
    },
  );

  test.skipIf(process.platform !== "linux")(
    "a child that outlives its agent is reported as an orphan",
    async () => {
      const member = new Page(hub.port, null, "/message?guard=software-factory&label=builder");
      const agentPid = (await ready(member)).result._meta.pid as number;
      const childPid = await spawnUnder(member);
      await guardian("POST", "/guardian/scan");

      // Only the agent dies (not its process group), as when an agent crashes
      process.kill(agentPid, "SIGKILL");
      await member.closed;
      try {
        const report = await guardian("POST", "/guardian/scan");
        expect(report.guarded).toEqual([]);
        expect(report.flagged).toEqual([
          expect.objectContaining({
            pid: childPid,
            orphan: true,
            reasons: ["stuck", "hog", "orphan"],
          }),
        ]);
      } finally {
        process.kill(childPid, "SIGKILL");
      }
    },
  );

  test("GET /guardian before any scan says so", async () => {
    expect(await guardian()).toMatchObject({ scannedAt: null, processes: [], flagged: [] });
  });

  test.skipIf(process.platform !== "linux")(
    "kill ends the process and its children; nothing else, and only for the right start time",
    async () => {
      const member = new Page(hub.port, null, "/message?guard=software-factory&label=tester");
      const agentPid = (await ready(member)).result._meta.pid as number;
      const shPid = await spawnUnder(member, "spawn-tree");
      const report = await guardian("POST", "/guardian/scan");
      const sh = report.processes.find((p: Msg) => p.pid === shPid);
      const sleeper = report.processes.find((p: Msg) => p.ppid === shPid);
      expect(sh.command).toBe("sh -c sleep 300 & wait");
      expect(sleeper.command).toBe("sleep 300");

      // Refused: another start time, the agent itself, a body that isn't JSON or isn't complete
      expect(await send("/guardian/kill", { pid: shPid, startTicks: sh.startTicks + 1 })).toEqual({
        status: 404,
        body: { ok: false, reason: "not-watched" },
      });
      expect((await send("/guardian/kill", { pid: agentPid, startTicks: 0 })).status).toBe(404);
      expect((await send("/guardian/kill", "pid=1", "POST", "text/plain")).status).toBe(415);
      expect((await send("/guardian/kill", { pid: shPid })).status).toBe(400);
      expect(alive(shPid) && alive(sleeper.pid)).toBe(true);

      const killed = await send("/guardian/kill", { pid: shPid, startTicks: sh.startTicks });
      expect(killed).toEqual({ status: 200, body: { ok: true, pids: [sleeper.pid, shPid] } });
      await until(() => !alive(shPid) && !alive(sleeper.pid), "the tree to end");
      expect(alive(agentPid)).toBe(true);
      expect((await guardian()).events[0]).toMatchObject({ kind: "killed", pid: shPid });
      await member.close();
    },
  );

  test("interrupt stops a guarded connection's turn; the agent stays", async () => {
    const member = new Page(hub.port, null, "/message?guard=agents-teams&label=geo");
    const agentPid = (await ready(member)).result._meta.pid as number;
    const { result } = await member.call("session/new", { cwd: "/", mcpServers: [] });
    const [connection] = (await guardian()).guarded.map((g: Msg) => g.connection);
    expect(await send("/guardian/interrupt", { connection })).toEqual({
      status: 409,
      body: { ok: false, reason: "no-turn" },
    });

    const turn = member.call("session/prompt", {
      sessionId: result.sessionId,
      prompt: [{ type: "text", text: "hold" }],
    });
    await until(() => member.text(result.sessionId).includes("chunk2"), "the turn to start");
    expect((await guardian()).guarded[0]).toMatchObject({ turnActive: true });
    expect(await send("/guardian/interrupt", { connection })).toEqual({
      status: 200,
      body: { ok: true, sessionId: result.sessionId },
    });
    expect((await turn).result.stopReason).toBe("cancelled");
    expect(alive(agentPid)).toBe(true);
    expect((await guardian()).events[0]).toMatchObject({ kind: "interrupted", pid: agentPid });
    expect((await send("/guardian/interrupt", { connection: "#99" })).status).toBe(404);
    await member.close();
  });

  test.skipIf(process.platform !== "linux")(
    "settings are changed over HTTP, and auto-kill ends an idle child on its second scan",
    async () => {
      expect((await send("/guardian/settings", { autoKill: "yes" }, "PUT")).status).toBe(400);
      expect((await send("/guardian/settings", { nope: 1 }, "PUT")).status).toBe(400);

      const member = new Page(hub.port, null, "/message?guard=agents-teams&label=geo");
      const pid = await spawnUnder(member);
      const changed = await send("/guardian/settings", { autoKill: true }, "PUT");
      expect(changed.status).toBe(200);
      expect(changed.body.settings).toMatchObject({ autoKill: true, minAgeMs: 0 });
      // That scan was the first: its CPU isn't known yet, so it isn't known to be idle
      expect(alive(pid)).toBe(true);

      await sleep(200);
      const report = await guardian("POST", "/guardian/scan");
      expect(report.events[0]).toMatchObject({ kind: "auto-killed", pid });
      await until(() => !alive(pid), "the idle child to end");
      await member.close();
    },
  );
});
