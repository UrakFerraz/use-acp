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
  FactoryPromptRow,
  FactoryRunRow,
} from "../../backend/src/contract.ts";

/**
 * Tracer: every event lands in JSONL and the backend AS IT HAPPENS (upstream's tracer.py, whose
 * SQLite is our Postgres behind /api/factory/ingest). Files are the raw record; the backend is
 * the queryable mirror the UI polls.
 *
 * "Code disposes" also means an ADW can never be brought down by its own tracing: a dropped
 * backend, a flaky network or a full queue never throws into the runner. Every method is
 * fire-and-forget; the queue, retries and the jsonl mirror are this module's own problem.
 */
export interface FactoryTracer {
  run(row: Omit<FactoryRunRow, "adw_id" | "rev">): void;
  phase(row: Omit<FactoryPhaseRow, "adw_id" | "rev">): void;
  agentSession(row: Omit<FactoryAgentSessionRow, "adw_id" | "rev">): void;
  prompt(row: Omit<FactoryPromptRow, "id" | "adw_id" | "rev">): void;
  /** Records an event, stamping `started_at` now unless given; returns its id. */
  event(
    row: Omit<FactoryEventRow, "event_id" | "adw_id" | "started_at"> & { started_at?: string },
  ): string;
  envelope(row: Omit<FactoryEnvelopeRow, "envelope_id" | "adw_id" | "created_at">): void;
  gate(row: Omit<FactoryGateRow, "id" | "adw_id" | "created_at">): void;
  /** Sends whatever is queued right now; a failure stays queued for the next flush. */
  flush(): Promise<void>;
  /** Flushes with a deadline, so a shutdown path can't hang forever on a dead backend. */
  close(timeoutMs?: number): Promise<void>;
}

export interface CreateTracerOptions {
  adwId: string;
  /** Defaults to FACTORY_API_URL, else the local backend */
  apiUrl?: string;
  /** Append-only mirror of every event, written whatever the backend's health */
  eventsLogPath: string;
  /** How many append-only rows (events/envelopes/gates) to keep queued before dropping the oldest */
  maxQueue?: number;
  /** Auto-flush cadence, ms. 0 disables the timer (tests drive flush()) */
  intervalMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  backoffStartMs?: number;
  backoffMaxMs?: number;
  /**
   * While the run is `running`, re-send its row after this long without any successful send, so
   * the backend can tell a quiet run (a long agent call) from a dead process. Default 15 s.
   */
  heartbeatMs?: number;
}

export const DEFAULT_API_URL = "http://127.0.0.1:3010/api/factory/ingest";
const DEFAULT_MAX_QUEUE = 2000;
const DEFAULT_INTERVAL_MS = 500;
const DEFAULT_BACKOFF_START_MS = 250;
const DEFAULT_BACKOFF_MAX_MS = 10_000;
/** Well under the backend's FACTORY_RUN_STALE_MS (60 s by default) */
const DEFAULT_HEARTBEAT_MS = 15_000;
/** The ingest route's per-array caps */
const BATCH_LIMITS = { events: 500, envelopes: 100, gates: 200 } as const;
/** An event that ends something the UI waits on is sent at once, not on the next tick. */
const URGENT_EVENTS = new Set(["phase_start", "phase_end", "agent_end", "error", "gate_fail"]);

type UpsertKind = "runs" | "phases" | "agents" | "prompts";
type AppendKind = "events" | "envelopes" | "gates";

function randomHex(bytes: number): string {
  return randomBytes(bytes).toString("hex");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `{...a, ...b}` where an undefined value in `b` never erases what `a` said. */
function mergeDefined<T extends object>(a: T | undefined, b: Partial<T>): T {
  const out = { ...(a ?? {}) } as Record<string, unknown>;
  for (const [key, value] of Object.entries(b)) if (value !== undefined) out[key] = value;
  return out as T;
}

/**
 * Batches rows into POSTs against /api/factory/ingest.
 *
 * Upsert rows (run, phases, agent sessions, prompts) are coalesced per key: the tracer keeps each
 * key's full merged state and sends that, so a phase-end call that only says `status` still ships
 * the phase's `started_at`, and ten updates to one phase between flushes are one row. Every send
 * carries a fresh `rev`, so the backend never lets an older state overwrite a newer one.
 *
 * Append-only rows (events, envelopes, gates) queue in order, capped at `maxQueue` so a wedged
 * backend degrades instead of growing memory without bound.
 */
export function createTracer(opts: CreateTracerOptions): FactoryTracer {
  const apiUrl = opts.apiUrl ?? process.env.FACTORY_API_URL ?? DEFAULT_API_URL;
  const maxQueue = opts.maxQueue ?? DEFAULT_MAX_QUEUE;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => new Date());
  const adwId = opts.adwId;
  const backoffStartMs = opts.backoffStartMs ?? DEFAULT_BACKOFF_START_MS;
  const backoffMaxMs = opts.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS;
  const heartbeatMs = opts.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  let lastSentMs = now().getTime();

  let rev = 0;
  const state: Record<UpsertKind, Map<string, Record<string, unknown>>> = {
    runs: new Map(),
    phases: new Map(),
    agents: new Map(),
    prompts: new Map(),
  };
  const dirty: Record<UpsertKind, Set<string>> = {
    runs: new Set(),
    phases: new Set(),
    agents: new Set(),
    prompts: new Set(),
  };
  const queues: Record<AppendKind, unknown[]> = { events: [], envelopes: [], gates: [] };

  let flushing: Promise<void> | undefined;
  let again = false;
  let backoffMs = backoffStartMs;
  let closed = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  if (opts.intervalMs !== 0) {
    timer = setInterval(() => void flush(), opts.intervalMs ?? DEFAULT_INTERVAL_MS);
    timer.unref?.();
  }

  function upsert(kind: UpsertKind, key: string, row: Record<string, unknown>): void {
    const merged = mergeDefined(state[kind].get(key), row);
    merged.rev = ++rev;
    state[kind].set(key, merged);
    dirty[kind].add(key);
  }

  function append(kind: AppendKind, row: unknown): void {
    const queue = queues[kind];
    queue.push(row);
    if (queue.length > maxQueue) {
      queue.shift();
      console.error(`[factory-tracer] ${kind} queue exceeded ${maxQueue}, dropped the oldest row`);
    }
  }

  function pending(): number {
    return (
      Object.values(dirty).reduce((sum, keys) => sum + keys.size, 0) +
      Object.values(queues).reduce((sum, rows) => sum + rows.length, 0)
    );
  }

  /** Takes one request's worth of rows out of the queues, and a way to put them back. */
  function take(): { body: FactoryIngestBody; restore: () => void } | undefined {
    const body: Record<string, unknown[]> = {};
    const takenKeys: Array<[UpsertKind, string[]]> = [];
    for (const kind of Object.keys(dirty) as UpsertKind[]) {
      if (dirty[kind].size === 0) continue;
      const keys = [...dirty[kind]];
      dirty[kind].clear();
      takenKeys.push([kind, keys]);
      body[kind] = keys.map((key) => state[kind].get(key));
    }
    const takenRows: Array<[AppendKind, unknown[]]> = [];
    for (const kind of Object.keys(queues) as AppendKind[]) {
      if (queues[kind].length === 0) continue;
      const rows = queues[kind].splice(0, BATCH_LIMITS[kind]);
      takenRows.push([kind, rows]);
      body[kind] = rows;
    }
    if (Object.keys(body).length === 0) return undefined;
    return {
      body: body as FactoryIngestBody,
      restore: () => {
        // A key updated since is already dirty with its newer state; re-marking it is harmless.
        for (const [kind, keys] of takenKeys) for (const key of keys) dirty[kind].add(key);
        for (const [kind, rows] of takenRows) queues[kind].unshift(...rows);
      },
    };
  }

  async function send(): Promise<void> {
    for (;;) {
      const batch = take();
      if (!batch) return;
      try {
        const res = await fetchImpl(apiUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(batch.body),
        });
        if (!res.ok) {
          if (res.status >= 400 && res.status < 500) {
            // The backend rejected these rows as malformed: resending them verbatim would only
            // fail again, so they are dropped (the jsonl mirror still has the events).
            const detail = await res.text().catch(() => "");
            console.error(
              `[factory-tracer] ingest rejected (${res.status}): ${detail.slice(0, 500)}`,
            );
            backoffMs = backoffStartMs;
            continue;
          }
          throw new Error(`ingest failed with status ${res.status}`);
        }
        backoffMs = backoffStartMs;
        lastSentMs = now().getTime();
      } catch (error) {
        batch.restore();
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[factory-tracer] ingest error, will retry: ${message}`);
        await sleep(backoffMs);
        backoffMs = Math.min(backoffMs * 2, backoffMaxMs);
        return;
      }
    }
  }

  /** Re-sends a running run's row once nothing has gone out for `heartbeatMs`. */
  function beat(): void {
    if (closed || state.runs.get(adwId)?.status !== "running") return;
    if (now().getTime() - lastSentMs >= heartbeatMs) upsert("runs", adwId, {});
  }

  function flush(): Promise<void> {
    beat();
    if (flushing) {
      // Rows queued while a send is in flight go out right after it, not a tick later.
      again = true;
      return flushing;
    }
    flushing = (async () => {
      try {
        do {
          again = false;
          await send();
        } while (again);
      } finally {
        flushing = undefined;
      }
    })();
    return flushing;
  }

  function mirror(row: FactoryEventRow): void {
    try {
      mkdirSync(dirname(opts.eventsLogPath), { recursive: true });
      appendFileSync(opts.eventsLogPath, `${JSON.stringify(row)}\n`);
    } catch (error) {
      console.error(`[factory-tracer] could not mirror event to jsonl: ${String(error)}`);
    }
  }

  return {
    run(row) {
      upsert("runs", adwId, { ...row, adw_id: adwId });
    },
    phase(row) {
      upsert("phases", row.phase_id, { ...row, adw_id: adwId });
    },
    agentSession(row) {
      upsert("agents", row.agent, { ...row, adw_id: adwId });
    },
    prompt(row) {
      const id = `${row.phase_id}:${row.agent}`;
      upsert("prompts", id, { ...row, id, adw_id: adwId });
    },
    event(row) {
      const full: FactoryEventRow = {
        ...row,
        event_id: `evt_${randomHex(6)}`,
        adw_id: adwId,
        started_at: row.started_at ?? now().toISOString(),
      };
      append("events", full);
      mirror(full);
      if (URGENT_EVENTS.has(full.type) && timer) void flush();
      return full.event_id;
    },
    envelope(row) {
      append("envelopes", {
        ...row,
        envelope_id: `env_${randomHex(6)}`,
        adw_id: adwId,
        created_at: now().toISOString(),
      } satisfies FactoryEnvelopeRow);
    },
    gate(row) {
      append("gates", {
        ...row,
        id: `${row.phase_id}:${row.gate}:${row.attempt ?? 1}`,
        adw_id: adwId,
        created_at: now().toISOString(),
      } satisfies FactoryGateRow);
    },
    flush,
    async close(timeoutMs = 3000) {
      if (closed) return;
      closed = true;
      if (timer) clearInterval(timer);
      const deadline = Date.now() + timeoutMs;
      while (pending() > 0 && Date.now() < deadline) {
        await flush();
        if (pending() > 0) await sleep(Math.min(100, Math.max(0, deadline - Date.now())));
      }
    },
  };
}
