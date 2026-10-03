import { type Request, type Response, Router } from "express";
import type { Queryable } from "../../db.ts";
import { me } from "../../newio/auth.ts";
import { headCursor, LIVE_CURSOR, type NewioBus, replay } from "../../newio/bus.ts";
import type { NewioStreamEvent } from "../../newio/contract.ts";
import type { NewioContext } from "./context.ts";

const HEARTBEAT_MS = 25_000;

/**
 * Server-Sent Events: `GET /stream?after=<cursor>` replays what the caller missed since that
 * cursor, then follows live. Without `after` it starts at the head (the client has just loaded
 * fresh state). The first frame is `ready` with the cursor the stream starts from.
 */
export function streamRouter({ db, bus }: NewioContext): Router {
  const router = Router();
  router.get("/stream", (req, res) => serveStream(db, bus, me(res).id, req, res));
  return router;
}

/** One SSE stream for the audience `key` (or any of several): replay from `?after=`, then live */
export async function serveStream(
  db: Queryable,
  bus: NewioBus,
  key: string | string[],
  req: Request,
  res: Response,
): Promise<void> {
  const afterRaw = Number(req.query.after);
  const after = Number.isFinite(afterRaw) && afterRaw >= 0 ? afterRaw : null;

  res.status(200).set({
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  res.flushHeaders();

  let last = 0;
  const send = ({ cursor, event }: NewioStreamEvent) => {
    if (cursor === LIVE_CURSOR) {
      res.write(`event: newio\ndata: ${JSON.stringify({ cursor, event })}\n\n`);
      return;
    }
    if (cursor <= last) return;
    last = cursor;
    res.write(`id: ${cursor}\nevent: newio\ndata: ${JSON.stringify({ cursor, event })}\n\n`);
  };

  // Listen before replaying, so nothing published in between is lost; replay owns `last`
  const pending: NewioStreamEvent[] = [];
  let live = false;
  const unsubscribe = bus.subscribe(key, (event) => (live ? send(event) : pending.push(event)));
  const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
  req.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });

  try {
    if (after === null) {
      last = await headCursor(db);
    } else {
      last = after;
      for (const event of await replay(db, key, after)) send(event);
    }
    res.write(`event: ready\ndata: ${JSON.stringify({ cursor: last })}\n\n`);
    for (const event of pending.splice(0)) send(event);
    live = true;
  } catch (error) {
    console.error("[newio] stream replay failed:", (error as Error).message);
    res.end();
  }
}
