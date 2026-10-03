import { EventEmitter } from "node:events";
import type { Queryable } from "../db.ts";
import type { NewioEvent, NewioStreamEvent } from "./contract.ts";

/** The cursor of an event that was never stored (see `publishLive`) */
export const LIVE_CURSOR = -1;

/** The audience key the connector daemon listens as */
export const DAEMON_AUDIENCE = "daemon";

interface Published extends NewioStreamEvent {
  audience: string[];
}

/**
 * Newio's event bus: every event is written to `newio_events` (so a stream that reconnects can
 * replay what it missed, by cursor) and then handed to the live streams in this process.
 */
export class NewioBus {
  readonly #emitter = new EventEmitter();

  constructor() {
    // One listener per open stream: there is no meaningful cap
    this.#emitter.setMaxListeners(0);
  }

  async publish(db: Queryable, audience: Iterable<string | null | undefined>, event: NewioEvent) {
    const keys = [...new Set([...audience].filter((key): key is string => !!key))];
    if (keys.length === 0) return;
    const { rows } = await db.query(
      "INSERT INTO newio_events (type, audience, payload) VALUES ($1, $2, $3) RETURNING cursor",
      [event.type, keys, JSON.stringify(event)],
    );
    const cursor = Number((rows[0] as { cursor: string }).cursor);
    this.#emitter.emit("event", { cursor, event, audience: keys } satisfies Published);
  }

  /**
   * Hands an event to the live streams without storing it: state that is only worth having
   * now (an agent is typing, its context filled up). It carries cursor -1, which a stream
   * passes through without advancing, and a replay never contains.
   */
  publishLive(audience: Iterable<string | null | undefined>, event: NewioEvent): void {
    const keys = [...new Set([...audience].filter((key): key is string => !!key))];
    if (keys.length === 0) return;
    this.#emitter.emit("event", { cursor: LIVE_CURSOR, event, audience: keys } satisfies Published);
  }

  /** Calls `listener` with every event published from now on that any of `keys` may see */
  subscribe(keys: string | string[], listener: (event: NewioStreamEvent) => void): () => void {
    const wanted = Array.isArray(keys) ? keys : [keys];
    const onEvent = (published: Published) => {
      if (published.audience.some((key) => wanted.includes(key))) {
        listener({ cursor: published.cursor, event: published.event });
      }
    };
    this.#emitter.on("event", onEvent);
    return () => this.#emitter.off("event", onEvent);
  }
}

/** The stored events after `after` that any of `keys` may see, oldest first */
export async function replay(
  db: Queryable,
  keys: string | string[],
  after: number,
  limit = 2000,
): Promise<NewioStreamEvent[]> {
  const { rows } = await db.query(
    `SELECT cursor, payload FROM newio_events
      WHERE cursor > $1 AND audience && $2::text[]
      ORDER BY cursor LIMIT $3`,
    [after, Array.isArray(keys) ? keys : [keys], limit],
  );
  return (rows as Array<{ cursor: string; payload: NewioEvent }>).map((row) => ({
    cursor: Number(row.cursor),
    event: row.payload,
  }));
}

/** The newest cursor, where a fresh stream starts listening */
export async function headCursor(db: Queryable): Promise<number> {
  const { rows } = await db.query("SELECT COALESCE(max(cursor), 0) AS head FROM newio_events");
  return Number((rows[0] as { head: string }).head);
}
