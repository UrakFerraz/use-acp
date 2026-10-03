import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NewioStreamEvent } from "../../backend/src/newio/contract.ts";

/** Where the backend keeps Newio's files, and so the daemon token (backend/src/routes/newio) */
export const NEWIO_HOME = process.env.NEWIO_HOME ?? path.join(os.homedir(), ".newio-demo");

export const DEFAULT_API = process.env.NEWIO_API ?? "http://127.0.0.1:3010/api/newio";

/** The daemon token the backend wrote on first start, or NEWIO_DAEMON_TOKEN */
export function readDaemonToken(): string {
  if (process.env.NEWIO_DAEMON_TOKEN) return process.env.NEWIO_DAEMON_TOKEN;
  const file = path.join(NEWIO_HOME, "daemon-token");
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    throw new Error(
      `No daemon token at ${file}. Start the backend first (pnpm backend:dev): it writes the token on first start.`,
    );
  }
}

export class BackendError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "BackendError";
    this.status = status;
    this.code = code;
  }
}

const RECONNECT_MS = 2000;

/** The connector's side of /api/newio/daemon: REST calls and the event stream */
export class BackendClient {
  readonly base: string;
  readonly #token: string;

  constructor(base: string, token: string) {
    this.base = base.replace(/\/$/, "");
    this.#token = token;
  }

  async request<T>(method: string, route: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}/daemon${route}`, {
      method,
      headers: {
        authorization: `Bearer ${this.#token}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new BackendError(
        res.status,
        String(json.error ?? "error"),
        String(json.message ?? `${method} ${route} failed (${res.status})`),
      );
    }
    return json as T;
  }

  get = <T>(route: string) => this.request<T>("GET", route);
  post = <T>(route: string, body?: unknown) => this.request<T>("POST", route, body ?? {});
  put = <T>(route: string, body: unknown) => this.request<T>("PUT", route, body);
  patch = <T>(route: string, body: unknown) => this.request<T>("PATCH", route, body);

  /**
   * Follows the daemon's event stream, reconnecting with the last cursor so nothing is missed
   * across a backend restart. `onReady` fires after each (re)connect.
   */
  stream(handlers: {
    onEvent: (event: NewioStreamEvent) => void;
    onReady?: (reconnected: boolean) => void;
    onDown?: (error: Error) => void;
  }): { stop: () => void } {
    let cursor: number | null = null;
    let stopped = false;
    let controller: AbortController | null = null;
    let connections = 0;

    const run = async () => {
      while (!stopped) {
        controller = new AbortController();
        try {
          const query = cursor === null ? "" : `?after=${cursor}`;
          const res = await fetch(`${this.base}/daemon/stream${query}`, {
            headers: { authorization: `Bearer ${this.#token}` },
            signal: controller.signal,
          });
          if (!res.ok || !res.body) throw new Error(`stream answered ${res.status}`);
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let end = buffer.indexOf("\n\n");
            while (end >= 0) {
              const frame = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              end = buffer.indexOf("\n\n");
              const type = /^event: (.+)$/m.exec(frame)?.[1];
              const data = /^data: (.+)$/m.exec(frame)?.[1];
              if (!data) continue;
              if (type === "ready") {
                const ready = JSON.parse(data) as { cursor: number };
                if (cursor === null) cursor = ready.cursor;
                handlers.onReady?.(connections++ > 0);
              } else if (type === "newio") {
                const event = JSON.parse(data) as NewioStreamEvent;
                if (event.cursor >= 0) {
                  if (cursor !== null && event.cursor <= cursor) continue;
                  cursor = event.cursor;
                }
                handlers.onEvent(event);
              }
            }
          }
          throw new Error("stream ended");
        } catch (error) {
          if (stopped) return;
          handlers.onDown?.(error as Error);
          await new Promise((resolve) => setTimeout(resolve, RECONNECT_MS));
        }
      }
    };
    void run();
    return {
      stop: () => {
        stopped = true;
        controller?.abort();
      },
    };
  }
}
