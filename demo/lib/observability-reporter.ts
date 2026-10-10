/**
 * The row reporter, on its own so a Node bridge (the Software Factory) can import it by its `.ts`
 * path under type stripping: it imports types only and uses nothing but `fetch` and timers.
 * observability-api.ts re-exports it for the demo.
 */
import type { ObservabilityEventRow } from "./observability-events.ts";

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
  // What the backend last said when it refused rows, for the log
  let refusal = "";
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

  /** One request: saved, refused for good (a 4xx), or to be tried again later. */
  async function post(rows: ObservabilityEventRow[]): Promise<"saved" | "refused" | "retry"> {
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: rows }),
      });
    } catch {
      // Unreachable
      return "retry";
    }
    if (response.ok) return "saved";
    if (response.status >= 400 && response.status < 500) {
      refusal = `${response.status} ${await response.text().catch(() => "")}`.trim();
      return "refused";
    }
    // 5xx: the backend is up but unwell
    return "retry";
  }

  function settle(rows: ObservabilityEventRow[], saved: boolean) {
    const done = new Set(rows.map((row) => row.id));
    queue = queue.filter((row) => !done.has(row.id));
    commit();
    failures = 0;
    if (saved) for (const listener of [...listeners]) listener();
  }

  function backOff() {
    failures += 1;
    schedule(Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (failures - 1)));
  }

  async function sendBatches() {
    while (queue.length > 0 && !disposed) {
      const batch = queue.slice(0, maxBatch);
      const outcome = await post(batch);
      if (outcome === "retry") return backOff();
      if (outcome === "saved") {
        settle(batch, true);
        continue;
      }
      // The backend takes a batch whole or not at all, so one row it will never accept would
      // take the rest with it. Sent one by one, only that row is lost. Retrying a refused row
      // would block every row behind it forever, so it is dropped, loudly.
      for (const row of batch) {
        const single = batch.length === 1 ? "refused" : await post([row]);
        if (single === "retry") return backOff();
        if (single === "refused") {
          console.error(`[observability] backend rejected row ${row.id} (${refusal}); dropping it`);
        }
        settle([row], single === "saved");
      }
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
