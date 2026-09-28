import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  FactoryAgentSessionRow,
  FactoryEnvelopeRow,
  FactoryEventRow,
  FactoryGateRow,
  FactoryIngestBody,
  FactoryPhaseRow,
  FactoryRunRow,
} from "../../backend/src/contract.ts";

/**
 * "code disposes" also means the ADW pipeline can never be brought down by its own tracing: a
 * dropped backend, a flaky network, or a full ingest queue must never throw into `execute.ts` or
 * `runner.ts`. Every public method here is fire-and-forget from the caller's point of view; the
 * queue, retries and the jsonl mirror are this module's own problem.
 */
export interface FactoryTracer {
  run(row: Omit<FactoryRunRow, "adw_id" | "rev">): void;
  phase(row: Omit<FactoryPhaseRow, "adw_id" | "rev">): void;
  agent(row: Omit<FactoryAgentSessionRow, "adw_id" | "rev">): void;
  event(row: Omit<FactoryEventRow, "id" | "adw_id" | "occurred_at">): void;
  envelope(row: Omit<FactoryEnvelopeRow, "id" | "adw_id" | "rev">): void;
  gate(row: Omit<FactoryGateRow, "id" | "adw_id" | "rev">): void;
  /** Sends whatever is queued right now, retrying on failure per the tracer's own backoff. */
  flush(): Promise<void>;
  /** Flushes with a deadline, so a shutdown path can't hang forever on a dead backend. */
  close(timeoutMs?: number): Promise<void>;
}

export interface CreateTracerOptions {
  adwId: string;
  /** Defaults to FACTORY_API_URL ?? "http://127.0.0.1:3010/api/factory/ingest" */
  apiUrl?: string;
  /** Append-only mirror of every event, always written regardless of the backend's health */
  eventsLogPath: string;
  /** How many queued rows (across all kinds) to keep before dropping the oldest */
  maxQueue?: number;
  /** How often to auto-flush the queue on a timer, ms. 0 disables the timer (tests drive flush()) */
  intervalMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** Initial retry delay after a failed send, ms. Configurable so tests don't wait 250ms+ per retry. */
  backoffStartMs?: number;
  backoffMaxMs?: number;
}

const DEFAULT_API_URL = "http://127.0.0.1:3010/api/factory/ingest";
const DEFAULT_MAX_QUEUE = 2000;
const DEFAULT_INTERVAL_MS = 1000;
const DEFAULT_BACKOFF_START_MS = 250;
const DEFAULT_BACKOFF_MAX_MS = 10_000;

type QueueKind = "runs" | "phases" | "agents" | "events" | "envelopes" | "gates";

function randomHex(bytes: number): string {
  return randomBytes(bytes).toString("hex");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Batches run/phase/agent/event/envelope/gate rows into POSTs against `/api/factory/ingest`,
 * matching FactoryIngestBody's shape exactly. Never throws into the caller: every failure is
 * caught, logged, and retried with exponential backoff on the next flush. A `maxQueue` cap drops
 * the oldest queued row (per kind) with a warning, so a wedged backend degrades gracefully
 * instead of growing this process's memory without bound. Every event is also mirrored to
 * `eventsLogPath` (jsonl, append-only) as the durable record when the backend is unreachable.
 */
export function createTracer(opts: CreateTracerOptions): FactoryTracer {
  const apiUrl = opts.apiUrl ?? process.env.FACTORY_API_URL ?? DEFAULT_API_URL;
  const maxQueue = opts.maxQueue ?? DEFAULT_MAX_QUEUE;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => new Date());
  const adwId = opts.adwId;

  let rev = 0;
  const nextRev = () => ++rev;

  const queues: Record<QueueKind, unknown[]> = {
    runs: [],
    phases: [],
    agents: [],
    events: [],
    envelopes: [],
    gates: [],
  };

  const backoffStartMs = opts.backoffStartMs ?? DEFAULT_BACKOFF_START_MS;
  const backoffMaxMs = opts.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS;
  let flushing = false;
  let backoffMs = backoffStartMs;
  let closed = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  if (opts.intervalMs !== 0) {
    timer = setInterval(() => {
      void flush();
    }, opts.intervalMs ?? DEFAULT_INTERVAL_MS);
    timer.unref?.();
  }

  function push(kind: QueueKind, row: unknown): void {
    const queue = queues[kind];
    queue.push(row);
    if (queue.length > maxQueue) {
      queue.shift();
      console.error(`[factory-tracer] ${kind} queue exceeded ${maxQueue}, dropped oldest row`);
    }
  }

  function totalQueued(): number {
    return Object.values(queues).reduce((sum, q) => sum + q.length, 0);
  }

  function drainBody(): { body: FactoryIngestBody; counts: Record<QueueKind, number> } | undefined {
    const counts = {} as Record<QueueKind, number>;
    const body: FactoryIngestBody = {};
    let any = false;
    for (const kind of Object.keys(queues) as QueueKind[]) {
      const queue = queues[kind];
      counts[kind] = queue.length;
      if (queue.length > 0) {
        (body as Record<string, unknown>)[kind] = queue;
        any = true;
      }
    }
    return any ? { body, counts } : undefined;
  }

  function requeue(body: FactoryIngestBody): void {
    for (const kind of Object.keys(queues) as QueueKind[]) {
      const rows = (body as Record<string, unknown[] | undefined>)[kind];
      if (!rows) continue;
      queues[kind] = [...rows, ...queues[kind]];
    }
  }

  async function flush(): Promise<void> {
    if (flushing) return;
    flushing = true;
    try {
      // Loop until the queue is empty or a send fails (leaving what failed queued for later).
      for (;;) {
        const drained = drainBody();
        if (!drained) return;
        // Rows are cleared from the live queues now; a failure requeues them (see catch below),
        // preserving order relative to anything pushed while this send was in flight.
        for (const kind of Object.keys(queues) as QueueKind[]) queues[kind] = [];

        try {
          const res = await fetchImpl(apiUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(drained.body),
          });
          if (!res.ok) {
            if (res.status >= 400 && res.status < 500) {
              // A 4xx means the backend rejected these rows as malformed; retrying verbatim
              // would just fail again, so they're dropped rather than requeued.
              console.error(
                `[factory-tracer] ingest rejected (${res.status}): dropping ${JSON.stringify(drained.counts)}`,
              );
              backoffMs = backoffStartMs;
              continue;
            }
            throw new Error(`ingest failed with status ${res.status}`);
          }
          backoffMs = backoffStartMs;
          // Sent successfully; loop again in case more was queued while awaiting fetch.
        } catch (error) {
          requeue(drained.body);
          const message = error instanceof Error ? error.message : String(error);
          console.error(`[factory-tracer] ingest error, will retry: ${message}`);
          await sleep(backoffMs);
          backoffMs = Math.min(backoffMs * 2, backoffMaxMs);
          return;
        }
      }
    } finally {
      flushing = false;
    }
  }

  function mirrorEvent(row: FactoryEventRow): void {
    try {
      mkdirSync(dirname(opts.eventsLogPath), { recursive: true });
      appendFileSync(opts.eventsLogPath, `${JSON.stringify(row)}\n`);
    } catch (error) {
      console.error(`[factory-tracer] could not mirror event to jsonl: ${String(error)}`);
    }
  }

  return {
    run(row) {
      push("runs", { ...row, adw_id: adwId, rev: nextRev() } satisfies FactoryRunRow);
    },
    phase(row) {
      push("phases", { ...row, adw_id: adwId, rev: nextRev() } satisfies FactoryPhaseRow);
    },
    agent(row) {
      push("agents", { ...row, adw_id: adwId, rev: nextRev() } satisfies FactoryAgentSessionRow);
    },
    event(row) {
      const full: FactoryEventRow = {
        ...row,
        id: `evt_${randomHex(6)}`,
        adw_id: adwId,
        occurred_at: now().toISOString(),
      };
      push("events", full);
      mirrorEvent(full);
    },
    envelope(row) {
      push("envelopes", {
        ...row,
        id: `env_${randomHex(6)}`,
        adw_id: adwId,
        rev: nextRev(),
      } satisfies FactoryEnvelopeRow);
    },
    gate(row) {
      push("gates", {
        ...row,
        id: `gate_${randomHex(6)}`,
        adw_id: adwId,
        rev: nextRev(),
      } satisfies FactoryGateRow);
    },
    flush,
    async close(timeoutMs = 3000) {
      if (closed) return;
      closed = true;
      if (timer) clearInterval(timer);
      const deadline = Date.now() + timeoutMs;
      while (totalQueued() > 0 && Date.now() < deadline) {
        await flush();
        if (totalQueued() > 0) await sleep(Math.min(100, Math.max(0, deadline - Date.now())));
      }
    },
  };
}
