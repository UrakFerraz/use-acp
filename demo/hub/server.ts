import { type ChildProcess, spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { CLIENT_PROTOCOL_PREFIX, clientIdFromProtocol } from "./args.ts";
import { AcpHub, type ChildHandlers, type ChildLink } from "./hub-core.ts";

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
  /** Seconds between pings; a socket that misses one is dropped, which is what lets its agent idle out */
  pingMs?: number;
}

export interface RunningHub {
  hub: AcpHub;
  server: Server;
  port: number;
  close(): Promise<void>;
}

const KILL_GRACE_MS = 5000;

function spawnAgent(
  command: string[],
  handlers: ChildHandlers,
  log: (line: string) => void,
  running: Set<ChildProcess>,
): ChildLink {
  const [program, ...args] = command as [string, ...string[]];
  // Its own process group, so stopping the agent stops everything it started (npx, then the agent)
  const child: ChildProcess = spawn(program, args, {
    stdio: ["pipe", "pipe", "inherit"],
    detached: true,
  });

  running.add(child);
  let exited = false;
  let buffered = "";
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    buffered += chunk;
    let newline = buffered.indexOf("\n");
    while (newline !== -1) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      if (line) handlers.onMessage(line);
      newline = buffered.indexOf("\n");
    }
  });
  child.stdin?.on("error", () => {});
  child.on("error", (error) => {
    running.delete(child);
    log(`could not start "${command.join(" ")}": ${error.message}`);
    if (!exited) {
      exited = true;
      handlers.onExit();
    }
  });
  child.on("exit", () => {
    running.delete(child);
    if (exited) return;
    exited = true;
    handlers.onExit();
  });

  const signal = (name: NodeJS.Signals) => {
    try {
      if (child.pid) process.kill(-child.pid, name);
    } catch {
      // Already gone
    }
  };

  return {
    pid: child.pid,
    send: (text) => {
      child.stdin?.write(`${text}\n`);
    },
    kill: () => {
      if (exited) return;
      signal("SIGTERM");
      setTimeout(() => {
        if (!exited) signal("SIGKILL");
      }, KILL_GRACE_MS).unref();
    },
  };
}

export async function startHub(options: HubServerOptions): Promise<RunningHub> {
  const log = (line: string) => {
    if (!options.quiet) console.error(`[hub :${options.port}] ${line}`);
  };
  const running = new Set<ChildProcess>();
  const hub = new AcpHub({
    spawn: (handlers) => spawnAgent(options.command, handlers, log, running),
    idleTtlMs: options.idleTtlMs,
    log,
  });

  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url?.split("?")[0] === "/status") {
      response.writeHead(200, {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
      });
      response.end(JSON.stringify({ command: options.command, ...hub.status() }));
      return;
    }
    response.writeHead(426, { "content-type": "text/plain" });
    response.end("ACP hub: connect with a WebSocket, or GET /status\n");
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

  const alive = new WeakMap<WebSocket, boolean>();
  wss.on("connection", (socket) => {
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
    server,
    port,
    close: async () => {
      clearInterval(pinger);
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
