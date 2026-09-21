import type {
  FiltersResponse,
  GroupBy,
  SessionsResponse,
  SummaryResponse,
  TurnsResponse,
} from "../../backend/src/contract.ts";
import type { ObservabilityEventRow } from "./observability-events.js";

export const EVENTS_ENDPOINT = "/api/observability/events";

export interface ObservabilityReporterOptions {
  endpoint?: string;
  /** How long a row waits for company before it is sent */
  flushMs?: number;
  /** Rows per request. The backend accepts 500. */
  maxBatch?: number;
  /** Rows kept while the backend is unreachable; past this, the oldest are dropped */
  maxQueue?: number;
  fetchImpl?: typeof fetch;
}

export interface ObservabilityReporter {
  push(rows: ObservabilityEventRow[]): void;
  /** Sends everything queued. Resolves when the queue is empty or the backend is unreachable. */
  flush(): Promise<void>;
  /**
   * Rows not yet confirmed saved, oldest first: queued, and in flight. The same array is returned
   * until the queue changes, which is what lets React read it with useSyncExternalStore.
   */
  pending(): ObservabilityEventRow[];
  /** Called after each request that the backend accepted. Returns an unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** Called whenever `pending()` changes: rows arrive, are saved, or are dropped. */
  subscribePending(listener: () => void): () => void;
  dispose(): void;
}

const MAX_BACKOFF_MS = 30_000;
// keepalive requests share a 64KB budget across the page; a row is well under 1KB
const KEEPALIVE_BATCH = 50;

/**
 * Batches rows and posts them to the backend, keeping them queued until the backend says it has
 * them. The backend ignores ids it already holds, so re-sending is always safe, which is what
 * lets every failure path here simply keep the rows and try again.
 */
export function createObservabilityReporter(
  options: ObservabilityReporterOptions = {},
): ObservabilityReporter {
  const {
    endpoint = EVENTS_ENDPOINT,
    flushMs = 2000,
    maxBatch = 100,
    maxQueue = 1000,
    fetchImpl = (...args) => fetch(...args),
  } = options;

  let queue: ObservabilityEventRow[] = [];
  let snapshot: ObservabilityEventRow[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  let running: Promise<void> | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();
  const pendingListeners = new Set<() => void>();

  // Publish the queue as a new immutable snapshot, and tell whoever is watching
  function commit() {
    snapshot = queue.slice();
    for (const listener of [...pendingListeners]) listener();
  }

  function schedule(delay: number) {
    if (disposed || timer !== null || queue.length === 0) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, delay);
  }

  async function sendBatches() {
    while (queue.length > 0 && !disposed) {
      const batch = queue.slice(0, maxBatch);
      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ events: batch }),
        });
      } catch {
        // Unreachable: keep the rows and back off
        failures += 1;
        schedule(Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (failures - 1)));
        return;
      }

      if (response.ok || (response.status >= 400 && response.status < 500)) {
        // A 4xx is the backend refusing these rows for good. Retrying would block every row
        // behind them forever, so they are dropped, loudly.
        if (!response.ok) {
          console.error(
            `[observability] backend rejected ${batch.length} rows (${response.status}); dropping them`,
            await response.text().catch(() => ""),
          );
        }
        const sent = new Set(batch.map((row) => row.id));
        queue = queue.filter((row) => !sent.has(row.id));
        commit();
        failures = 0;
        if (response.ok) for (const listener of [...listeners]) listener();
        continue;
      }

      // 5xx: the backend is up but unwell
      failures += 1;
      schedule(Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (failures - 1)));
      return;
    }
  }

  function flush(): Promise<void> {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (!running) {
      running = sendBatches().finally(() => {
        running = null;
        // Rows pushed while a request was in flight still need their turn
        if (queue.length > 0 && failures === 0) schedule(flushMs);
      });
    }
    return running;
  }

  // Leaving the page: fire what is queued without awaiting. Rows stay queued, because if the
  // page survives (back/forward cache) the normal flush resends them, and a duplicate is a no-op.
  function flushOnHide() {
    for (let i = 0; i < queue.length; i += KEEPALIVE_BATCH) {
      void fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: queue.slice(i, i + KEEPALIVE_BATCH) }),
        keepalive: true,
      }).catch(() => {});
    }
  }

  if (typeof window !== "undefined") window.addEventListener("pagehide", flushOnHide);

  return {
    push(rows) {
      if (disposed || rows.length === 0) return;
      queue.push(...rows);
      if (queue.length > maxQueue) {
        const dropped = queue.length - maxQueue;
        queue = queue.slice(dropped);
        console.warn(`[observability] backend unreachable; dropped the ${dropped} oldest rows`);
      }
      commit();
      schedule(failures === 0 ? flushMs : Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (failures - 1)));
    },
    flush,
    pending: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribePending(listener) {
      pendingListeners.add(listener);
      return () => pendingListeners.delete(listener);
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (typeof window !== "undefined") window.removeEventListener("pagehide", flushOnHide);
    },
  };
}

let shared: ObservabilityReporter | null = null;

/** The one reporter the demo shares, created on first use so importing this module has no effect. */
export function getObservabilityReporter(): ObservabilityReporter {
  shared ??= createObservabilityReporter();
  return shared;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export const OBSERVABILITY_BASE = "/api/observability";

/** The filters every read accepts. Empty values are left out rather than sent. */
export interface ObservabilityFilters {
  from?: string;
  to?: string;
  agentId?: string;
  model?: string;
  sessionId?: string;
}

export class ObservabilityApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ObservabilityApiError";
    this.status = status;
  }
}

export interface ObservabilityClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface ObservabilityClient {
  summary(
    groupBy: GroupBy,
    filters?: ObservabilityFilters & { limit?: number },
    signal?: AbortSignal,
  ): Promise<SummaryResponse>;
  sessions(
    filters?: ObservabilityFilters & { limit?: number },
    signal?: AbortSignal,
  ): Promise<SessionsResponse>;
  turns(
    filters?: ObservabilityFilters & { limit?: number; before?: string },
    signal?: AbortSignal,
  ): Promise<TurnsResponse>;
  filters(signal?: AbortSignal): Promise<FiltersResponse>;
}

function queryString(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/**
 * Typed reads over GET /api/observability/*. A network failure rejects with the fetch's own
 * TypeError and a non-2xx with an ObservabilityApiError; callers treat both as "the backend is
 * not there" and fall back to what the tab holds in memory.
 */
export function createObservabilityClient(
  options: ObservabilityClientOptions = {},
): ObservabilityClient {
  const { baseUrl = OBSERVABILITY_BASE, fetchImpl = (...args) => fetch(...args) } = options;

  async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await fetchImpl(`${baseUrl}${path}`, { signal });
    if (!response.ok) {
      throw new ObservabilityApiError(response.status, `GET ${path} failed: ${response.status}`);
    }
    return (await response.json()) as T;
  }

  return {
    summary: (groupBy, filters = {}, signal) =>
      get(`/summary${queryString({ ...filters, groupBy })}`, signal),
    sessions: (filters = {}, signal) => get(`/sessions${queryString({ ...filters })}`, signal),
    turns: (filters = {}, signal) => get(`/turns${queryString({ ...filters })}`, signal),
    filters: (signal) => get("/filters", signal),
  };
}

let sharedClient: ObservabilityClient | null = null;

export function getObservabilityClient(): ObservabilityClient {
  sharedClient ??= createObservabilityClient();
  return sharedClient;
}
