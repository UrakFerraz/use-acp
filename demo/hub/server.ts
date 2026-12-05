import type { ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { CLIENT_PROTOCOL_PREFIX, clientIdFromProtocol, guardFromUrl } from "./args.ts";
import type { GuardOrigin } from "./guardian/classify.ts";
import {
  type GuardianOptions,
  guardianEnv,
  ProcessGuardian,
  parseSettingsPatch,
} from "./guardian/guardian.ts";
import { AcpHub } from "./hub-core.ts";
import { KILL_GRACE_MS, spawnAgent } from "./spawn.ts";
import { formatTrace } from "./trace.ts";

/**
 * The hub on real WebSockets and real agent processes. See hub-core.ts for what it does and why;
 * this file is only the plumbing: an HTTP server whose `/status` describes the hub and whose
 * upgrades become sockets, and a child process per agent speaking one JSON message per line.
 */

export interface HubServerOptions {
  port: number;
  host?: string;
  command: string[];
  idleTtlMs?: number;
  quiet?: boolean;
  /** Guard every connection as this origin, even one whose URL doesn't say (see args.ts) */
  guard?: GuardOrigin;
  /**
   * The process guardian's options (settings, interval, test seams); read from GUARDIAN_* in the
   * environment when absent. It watches only guarded connections, so a hub without any never scans.
   */
  guardian?: Partial<Omit<GuardianOptions, "guarded" | "agentCommand" | "interrupt">>;
  /** Seconds between pings; a socket that misses one is dropped, which is what lets its agent idle out */
  pingMs?: number;
}

export interface RunningHub {
  hub: AcpHub;
  guardian: ProcessGuardian;
  server: Server;
  port: number;
  close(): Promise<void>;
}

export async function startHub(options: HubServerOptions): Promise<RunningHub> {
  const log = (line: string) => {
    if (!options.quiet) console.error(`[hub :${options.port}] ${line}`);
  };
  const running = new Set<ChildProcess>();
  // Every message in and out of every agent, as stdio-to-ws printed them; --quiet silences it
  const colors = process.stderr.isTTY === true;
  const hub = new AcpHub({
    spawn: (handlers) => spawnAgent(options.command, handlers, log, running),
    idleTtlMs: options.idleTtlMs,
    guard: options.guard,
    log,
    trace: options.quiet
      ? undefined
      : (direction, connection, text) => {
          console.error(formatTrace(direction, connection, text, colors));
        },
  });

  const guardian = new ProcessGuardian({
    ...(options.guardian ?? guardianEnv(process.env)),
    guarded: () => hub.guarded(),
    interrupt: (connection) => hub.interrupt(connection),
    agentCommand: options.command,
    log,
  });
  guardian.start();

  const server = createServer((request, response) => {
    const path = request.url?.split("?")[0];
    if (request.method === "GET" && path === "/status") {
      json(response, 200, { command: options.command, ...hub.status() }, true);
      return;
    }
    if (path === "/guardian" || path?.startsWith("/guardian/")) {
      guardianRoute(guardian, request, response, path).catch((error: unknown) => {
        const status = error instanceof HttpError ? error.status : 500;
        if (!response.headersSent) json(response, status, { error: (error as Error).message });
      });
      return;
    }
    response.writeHead(426, { "content-type": "text/plain" });
    response.end("ACP hub: connect with a WebSocket, or GET /status or /guardian\n");
  });

  const wss = new WebSocketServer({
    server,
    // Accept the page's client-id subprotocol (the browser fails the connection if it is not echoed)
    handleProtocols: (protocols) => {
      for (const protocol of protocols)
        if (protocol.startsWith(CLIENT_PROTOCOL_PREFIX)) return protocol;
      return false;
    },
  });

  // ws re-emits the HTTP server's errors here, and an EventEmitter with no "error" listener
  // throws: a port already in use would crash with a stack trace before the listen promise
  // below could reject with it
  wss.on("error", () => {});

  const alive = new WeakMap<WebSocket, boolean>();
  wss.on("connection", (socket, request) => {
    const clientId = clientIdFromProtocol(socket.protocol);
    alive.set(socket, true);
    socket.on("pong", () => alive.set(socket, true));

    const connection = hub.connect(
      {
        send: (text) => {
          if (socket.readyState === WebSocket.OPEN) socket.send(text);
        },
        close: (code, reason) => socket.close(code, reason),
      },
      clientId,
      guardFromUrl(request.url),
    );
    socket.on("message", (data) => connection.message(data.toString()));
    socket.on("close", () => connection.close());
    socket.on("error", (error) => log(`socket error: ${error.message}`));
  });

  const pinger = setInterval(() => {
    for (const socket of wss.clients) {
      if (alive.get(socket) === false) {
        socket.terminate();
        continue;
      }
      alive.set(socket, false);
      socket.ping();
    }
  }, options.pingMs ?? 30_000);
  pinger.unref();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : options.port;

  return {
    hub,
    guardian,
    server,
    port,
    close: async () => {
      clearInterval(pinger);
      guardian.stop();
      hub.shutdown();
      // Their SIGTERM went out; give them the grace period, after which the SIGKILL goes out too
      const deadline = Date.now() + KILL_GRACE_MS + 500;
      while (running.size > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      for (const socket of wss.clients) socket.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Reads are open to any page, as /status is; changes are sent without CORS (see readJson) */
function json(response: ServerResponse, status: number, body: unknown, cors = false) {
  response.writeHead(status, {
    "content-type": "application/json",
    ...(cors ? { "access-control-allow-origin": "*" } : {}),
  });
  response.end(JSON.stringify(body));
}

/**
 * A request's JSON body. Only `application/json`: a page on another site can't send that without a
 * CORS preflight, which the hub never grants, so no page open in a browser can end processes here.
 */
async function readJson(request: IncomingMessage): Promise<unknown> {
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    throw new HttpError(415, "send the body as application/json");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 16 * 1024) throw new HttpError(413, "body too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "the body is not JSON");
  }
}

const KILL_REFUSALS = { "not-watched": 404, gone: 410 } as const;
const INTERRUPT_REFUSALS = { "unknown-connection": 404, "no-turn": 409 } as const;

/**
 * The guardian over HTTP (see demo/hub/guardian):
 *
 *  - GET  /guardian            the last scan
 *  - POST /guardian/scan       scan now
 *  - POST /guardian/kill       {pid, startTicks}: end that process and everything under it
 *  - POST /guardian/interrupt  {connection}: stop that guarded connection's turn
 *  - PUT  /guardian/settings   any of {enabled, memoryLimitBytes, minAgeMs, autoKill}; then scans
 */
async function guardianRoute(
  guardian: ProcessGuardian,
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
): Promise<void> {
  const route = `${request.method} ${path}`;
  if (route === "GET /guardian") {
    json(response, 200, guardian.report(), true);
  } else if (route === "POST /guardian/scan") {
    json(response, 200, guardian.scan());
  } else if (route === "POST /guardian/kill") {
    const body = (await readJson(request)) as { pid?: unknown; startTicks?: unknown } | null;
    const pid = body?.pid;
    const startTicks = body?.startTicks;
    if (!Number.isInteger(pid) || !Number.isInteger(startTicks)) {
      throw new HttpError(400, "send {pid, startTicks}, both integers");
    }
    const result = guardian.kill(pid as number, startTicks as number);
    json(response, result.ok ? 200 : KILL_REFUSALS[result.reason], result);
  } else if (route === "POST /guardian/interrupt") {
    const body = (await readJson(request)) as { connection?: unknown } | null;
    if (typeof body?.connection !== "string") throw new HttpError(400, "send {connection}");
    const result = guardian.interrupt(body.connection);
    json(response, result.ok ? 200 : INTERRUPT_REFUSALS[result.reason], result);
  } else if (route === "PUT /guardian/settings") {
    let patch: ReturnType<typeof parseSettingsPatch>;
    try {
      patch = parseSettingsPatch(await readJson(request));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, (error as Error).message);
    }
    guardian.updateSettings(patch);
    json(response, 200, guardian.scan());
  } else {
    throw new HttpError(404, `no ${route}`);
  }
}
