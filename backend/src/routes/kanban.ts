import { type ErrorRequestHandler, Router } from "express";
import type { Queryable } from "../db.ts";
import {
  claimSchema,
  createCardSchema,
  type KanbanCard,
  moveCardSchema,
  retryCardSchema,
  updateCardSchema,
  workerStateSchema,
} from "../kanban/contract.ts";
import {
  COLUMN_NAMES,
  checkDelete,
  checkEdit,
  expireTransition,
  KanbanError,
  moveTransition,
  notFound,
  releaseTransition,
  retryTransition,
  revertTransition,
  workerTransition,
} from "../kanban/rules.ts";
import {
  addActivity,
  type CardWrite,
  claimCard,
  createCard,
  deleteCard,
  getCard,
  listActivity,
  listCancels,
  listCards,
  listHeld,
  listStaleHeld,
  touchWorker,
  updateCard,
} from "../queries/kanban.ts";

const kanbanErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof KanbanError) {
    res.status(error.status).json({ error: error.code, message: error.message });
    return;
  }
  next(error);
};

const param = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? "";

async function requireCardIn(db: Queryable, id: string): Promise<KanbanCard> {
  const card = await getCard(db, id);
  if (!card) throw notFound(`No card ${id}`);
  return card;
}

type TransitionPlan = (
  card: KanbanCard,
  now: string,
) => { write: CardWrite; activity: Array<[string, string]> } | null;

/**
 * Reads the card, works out what to write from what it read, and writes only if the card is
 * still in that run state and column: a move racing a worker report is re-applied to the newer
 * card instead of overwriting it. A plan that returns null leaves the card as it is.
 */
async function transitionCard(
  db: Queryable,
  id: string,
  plan: TransitionPlan,
): Promise<KanbanCard> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const card = await requireCardIn(db, id);
    const planned = plan(card, new Date().toISOString());
    if (!planned) return card;
    const updated = await updateCard(db, card.id, planned.write, card);
    if (updated) {
      await addActivity(db, card.id, planned.activity);
      return updated;
    }
  }
  throw new KanbanError(409, "busy", "The card kept changing; try again");
}

/**
 * Ends the runs of workers that went silent for longer than `staleMs` (see expireTransition).
 * The worker's loop calls /worker/cancels every 2 s, so a minute of silence means it is gone.
 * Returns the cards it ended.
 */
export async function sweepStaleClaims(db: Queryable, staleMs: number): Promise<KanbanCard[]> {
  const ended: KanbanCard[] = [];
  for (const { card, lastSeen } of await listStaleHeld(db, staleMs)) {
    const worker = { id: card.claimed_by ?? "", lastSeen };
    let changed = false;
    const after = await transitionCard(db, card.id, (current, now) => {
      const expired = expireTransition(current, worker, now);
      changed = expired !== null;
      return expired && { write: expired.patch, activity: expired.activity };
    });
    if (changed) ended.push(after);
  }
  return ended;
}

/**
 * The kanban board (see demo/KANBAN-PLAN.md): cards for the UI under /kanban/cards, and the
 * worker's side under /kanban/worker. Moves and worker reports go through the transitions in
 * backend/src/kanban/rules.ts, so a card's column and its run never disagree.
 *
 * Local-only like the rest of this backend: no auth.
 */
export function kanbanRouter(db: Queryable): Router {
  const router = Router();

  const requireCard = (id: string) => requireCardIn(db, id);
  const transition = (id: string, plan: TransitionPlan) => transitionCard(db, id, plan);

  router.get("/kanban/cards", async (_req, res) => {
    res.json({ cards: await listCards(db) });
  });

  router.post("/kanban/cards", async (req, res) => {
    const card = await createCard(db, createCardSchema.parse(req.body));
    await addActivity(db, card.id, [["create", `created in ${COLUMN_NAMES.backlog}`]]);
    res.status(201).json({ card });
  });

  router.get("/kanban/cards/:id", async (req, res) => {
    res.json({ card: await requireCard(param(req.params.id)) });
  });

  router.patch("/kanban/cards/:id", async (req, res) => {
    const body = updateCardSchema.parse(req.body);
    const card = await transition(param(req.params.id), (card) => {
      checkEdit(card, body);
      const changed = Object.keys(body).filter(
        (key) =>
          JSON.stringify(body[key as keyof typeof body]) !==
          JSON.stringify(card[key as keyof KanbanCard]),
      );
      const activity: Array<[string, string]> =
        changed.length > 0 ? [["edit", `edited ${changed.join(", ")}`]] : [];
      return { write: body, activity };
    });
    res.json({ card });
  });

  router.delete("/kanban/cards/:id", async (req, res) => {
    const card = await requireCard(param(req.params.id));
    checkDelete(card);
    // conditional on the run still being idle-ish: a worker may have claimed it meanwhile
    if (!(await deleteCard(db, card.id))) checkDelete(await requireCard(card.id));
    res.json({ ok: true });
  });

  router.post("/kanban/cards/:id/move", async (req, res) => {
    const body = moveCardSchema.parse(req.body);
    const card = await transition(param(req.params.id), (card, now) => {
      const { patch, activity } = moveTransition(card, body.column_id, now);
      const position = body.position ?? (body.column_id === card.column_id ? undefined : "end");
      return { write: { ...patch, column_id: body.column_id, position }, activity };
    });
    res.json({ card });
  });

  router.post("/kanban/cards/:id/retry", async (req, res) => {
    const body = retryCardSchema.parse(req.body ?? {});
    const card = await transition(param(req.params.id), (card, now) => {
      const { patch, activity } = retryTransition(card, now, body.adw_override);
      return { write: patch, activity };
    });
    res.json({ card });
  });

  // "Aprovar e publicar": lp_release for the card's branch (launchpad, demo/LAUNCHPAD-PROD-PLAN.md)
  router.post("/kanban/cards/:id/release", async (req, res) => {
    const card = await transition(param(req.params.id), (card, now) => {
      const { patch, activity } = releaseTransition(card, now);
      return { write: patch, activity };
    });
    res.json({ card });
  });

  // "Reverter": lp_revert for the card's live release
  router.post("/kanban/cards/:id/revert", async (req, res) => {
    const card = await transition(param(req.params.id), (card, now) => {
      const { patch, activity } = revertTransition(card, now);
      return { write: patch, activity };
    });
    res.json({ card });
  });

  router.get("/kanban/cards/:id/activity", async (req, res) => {
    const card = await requireCard(param(req.params.id));
    res.json({ activity: await listActivity(db, card.id) });
  });

  // --- worker -------------------------------------------------------------------------------

  router.post("/kanban/worker/claim", async (req, res) => {
    const { worker_id } = claimSchema.parse(req.body);
    await touchWorker(db, worker_id);
    const card = await claimCard(db, worker_id);
    if (card) await addActivity(db, card.id, [["run", `claimed by ${worker_id}`]]);
    res.json({ card });
  });

  router.post("/kanban/worker/cards/:id/state", async (req, res) => {
    const body = workerStateSchema.parse(req.body);
    await touchWorker(db, body.worker_id);
    const card = await transition(param(req.params.id), (card, now) => {
      const { patch, activity } = workerTransition(card, body, now);
      return { write: patch, activity };
    });
    res.json({ card });
  });

  router.get("/kanban/worker/held", async (req, res) => {
    const { worker_id } = claimSchema.parse(req.query);
    await touchWorker(db, worker_id);
    res.json({ cards: await listHeld(db, worker_id) });
  });

  router.get("/kanban/worker/cancels", async (req, res) => {
    const { worker_id } = claimSchema.parse(req.query);
    await touchWorker(db, worker_id);
    res.json({ cards: await listCancels(db, worker_id) });
  });

  router.use(kanbanErrorHandler);
  return router;
}
