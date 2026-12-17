import { randomUUID } from "node:crypto";
import type { Queryable } from "../db.ts";
import {
  type CreateCardBody,
  createCardSchema,
  FOLDER_HOLDING_STATES,
  type KanbanActivity,
  type KanbanCard,
} from "../kanban/contract.ts";
import type { CardPatch } from "../kanban/rules.ts";

const CARD_COLUMNS = [
  "id",
  "title",
  "description",
  "priority",
  "due_date::text AS due_date",
  "labels",
  "folder",
  "column_id",
  "position",
  "adw_override",
  "config_id",
  "run_state",
  "chosen_adw",
  "choice_reason",
  "acp_session_id",
  "adw_run_id",
  "error",
  "claimed_by",
  "claimed_at",
  "requested_at",
  "retry_at",
  "started_at",
  "finished_at",
  "branch",
  "run_adw",
  "release_sha",
  "release_from",
  "release_base",
  "release_url",
  "released_at",
  "reverted_at",
  "created_at",
  "updated_at",
].join(", ");

const TIMESTAMPS = [
  "claimed_at",
  "requested_at",
  "retry_at",
  "started_at",
  "finished_at",
  "released_at",
  "reverted_at",
  "created_at",
  "updated_at",
] as const;

/** pg hands timestamptz back as Date; the contract says ISO strings */
function toCard(row: unknown): KanbanCard {
  const card = { ...(row as Record<string, unknown>) };
  for (const key of TIMESTAMPS) {
    const value = card[key];
    if (value instanceof Date) card[key] = value.toISOString();
  }
  return card as unknown as KanbanCard;
}

/** The SQL for "after the last card of this column", with the column bound at $n */
const endOf = (n: number) =>
  `(SELECT COALESCE(MAX(position), 0) + 1 FROM kanban_cards WHERE column_id = $${n})`;

export async function listCards(db: Queryable): Promise<KanbanCard[]> {
  const { rows } = await db.query(
    `SELECT ${CARD_COLUMNS} FROM kanban_cards ORDER BY column_id, position, created_at`,
  );
  return rows.map(toCard);
}

export async function getCard(db: Queryable, id: string): Promise<KanbanCard | null> {
  const { rows } = await db.query(`SELECT ${CARD_COLUMNS} FROM kanban_cards WHERE id = $1`, [id]);
  return rows[0] ? toCard(rows[0]) : null;
}

/** A new card goes last in Backlog */
export async function createCard(db: Queryable, input: CreateCardBody): Promise<KanbanCard> {
  const body = createCardSchema.parse(input);
  const { rows } = await db.query(
    `INSERT INTO kanban_cards
       (id, title, description, priority, due_date, labels, folder, column_id, position,
        adw_override, config_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ${endOf(8)}, $9, $10)
     RETURNING ${CARD_COLUMNS}`,
    [
      randomUUID(),
      body.title,
      body.description,
      body.priority,
      body.due_date ?? null,
      body.labels,
      body.folder,
      "backlog",
      body.adw_override ?? null,
      body.config_id,
    ],
  );
  return toCard(rows[0]);
}

const EDITABLE = [
  "title",
  "description",
  "priority",
  "due_date",
  "labels",
  "folder",
  "adw_override",
  "config_id",
] as const;
const PATCHABLE = [
  "run_state",
  "chosen_adw",
  "choice_reason",
  "acp_session_id",
  "adw_run_id",
  "error",
  "claimed_by",
  "claimed_at",
  "requested_at",
  "retry_at",
  "started_at",
  "finished_at",
  "branch",
  "run_adw",
  "release_sha",
  "release_from",
  "release_base",
  "release_url",
  "released_at",
  "reverted_at",
] as const;

/** User edits and/or a transition's patch */
export type CardWrite = Partial<Record<(typeof EDITABLE)[number], unknown>> & CardPatch;

/**
 * Writes the given fields (user edits and/or a transition's patch) and returns the card. Column
 * names come only from the fixed lists above; values travel as parameters. `position: "end"`
 * puts the card after the last one in its (new) column.
 */
export async function updateCard(
  db: Queryable,
  id: string,
  fields: CardWrite,
  /** Only write if the card is still as it was read; null when it changed meanwhile */
  expect?: Pick<KanbanCard, "run_state" | "column_id">,
): Promise<KanbanCard | null> {
  const params: unknown[] = [id];
  const sets: string[] = ["updated_at = now()"];
  const set = (column: string, value: unknown) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };
  const record = fields as Record<string, unknown>;
  for (const column of [...EDITABLE, ...PATCHABLE]) {
    if (record[column] !== undefined) set(column, record[column]);
  }
  if (fields.column_id !== undefined) set("column_id", fields.column_id);
  if (typeof fields.position === "number") set("position", fields.position);
  else if (fields.position === "end") {
    // the new column if it changes, else the card's own
    if (fields.column_id !== undefined) {
      sets.push(`position = ${endOf(params.length)}`);
    } else {
      sets.push(
        "position = (SELECT COALESCE(MAX(o.position), 0) + 1 FROM kanban_cards o WHERE o.column_id = kanban_cards.column_id)",
      );
    }
  }
  let where = "id = $1";
  if (expect) {
    params.push(expect.run_state, expect.column_id);
    where += ` AND run_state = $${params.length - 1} AND column_id = $${params.length}`;
  }
  const { rows } = await db.query(
    `UPDATE kanban_cards SET ${sets.join(", ")} WHERE ${where} RETURNING ${CARD_COLUMNS}`,
    params,
  );
  return rows[0] ? toCard(rows[0]) : null;
}

/** Deletes a card no worker holds; false when a worker holds it (or it is gone) */
export async function deleteCard(db: Queryable, id: string): Promise<boolean> {
  const { rowCount } = await db.query(
    "DELETE FROM kanban_cards WHERE id = $1 AND NOT (run_state = ANY($2::text[]))",
    [id, FOLDER_HOLDING_STATES],
  );
  if (!rowCount) return false;
  await db.query("DELETE FROM kanban_card_activity WHERE card_id = $1", [id]);
  return true;
}

export async function addActivity(
  db: Queryable,
  cardId: string,
  lines: Array<[string, string]>,
): Promise<void> {
  if (lines.length === 0) return;
  await db.query(
    `INSERT INTO kanban_card_activity (card_id, kind, text)
     SELECT $1, kind, text FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS l(kind, text, n)
     ORDER BY n`,
    [cardId, lines.map(([kind]) => kind), lines.map(([, text]) => text)],
  );
}

export async function listActivity(db: Queryable, cardId: string): Promise<KanbanActivity[]> {
  const { rows } = await db.query(
    "SELECT id, card_id, at, kind, text FROM kanban_card_activity WHERE card_id = $1 ORDER BY id",
    [cardId],
  );
  return rows.map((row) => {
    const r = row as Omit<KanbanActivity, "at" | "id"> & { at: unknown; id: unknown };
    return { ...r, id: Number(r.id), at: r.at instanceof Date ? r.at.toISOString() : String(r.at) };
  });
}

/**
 * Hands one card to a worker, or nothing. A card is ready when it is pending (or queued and past
 * its retry time), no card holds its folder, and no older request waits on the same folder: each
 * folder runs one card at a time, oldest request first. SKIP LOCKED keeps two workers from taking
 * the same card.
 */
export async function claimCard(db: Queryable, workerId: string): Promise<KanbanCard | null> {
  const { rows } = await db.query(
    `WITH next AS (
       SELECT c.id FROM kanban_cards c
       WHERE c.run_state IN ('pending', 'queued')
         AND (c.retry_at IS NULL OR c.retry_at <= now())
         AND NOT EXISTS (
           SELECT 1 FROM kanban_cards h
           WHERE h.folder = c.folder AND h.run_state = ANY($2::text[]))
         AND NOT EXISTS (
           SELECT 1 FROM kanban_cards o
           WHERE o.folder = c.folder AND o.id <> c.id
             AND o.run_state IN ('pending', 'queued')
             AND (o.requested_at, o.id) < (c.requested_at, c.id))
       ORDER BY c.requested_at, c.id
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE kanban_cards SET
       run_state = 'choosing', claimed_by = $1, claimed_at = now(), retry_at = NULL,
       updated_at = now()
     FROM next WHERE kanban_cards.id = next.id
     RETURNING ${CARD_COLUMNS.replace(/^id,/, "kanban_cards.id AS id,")}`,
    [workerId, FOLDER_HOLDING_STATES],
  );
  return rows[0] ? toCard(rows[0]) : null;
}

/** Cards the worker holds (choosing, running, cancelling): what to resume or cancel after a restart */
export async function listHeld(db: Queryable, workerId: string): Promise<KanbanCard[]> {
  const { rows } = await db.query(
    `SELECT ${CARD_COLUMNS} FROM kanban_cards
     WHERE claimed_by = $1 AND run_state = ANY($2::text[]) ORDER BY claimed_at`,
    [workerId, FOLDER_HOLDING_STATES],
  );
  return rows.map(toCard);
}

/** Cards the worker should cancel */
export async function listCancels(db: Queryable, workerId: string): Promise<KanbanCard[]> {
  const { rows } = await db.query(
    `SELECT ${CARD_COLUMNS} FROM kanban_cards
     WHERE claimed_by = $1 AND run_state = 'cancelling' ORDER BY updated_at`,
    [workerId],
  );
  return rows.map(toCard);
}

/** A worker's heartbeat: every call it makes to /kanban/worker/* says it is alive */
export async function touchWorker(db: Queryable, workerId: string): Promise<void> {
  await db.query(
    `INSERT INTO kanban_workers (worker_id, last_seen) VALUES ($1, now())
     ON CONFLICT (worker_id) DO UPDATE SET last_seen = now()`,
    [workerId],
  );
}

export interface StaleHeldCard {
  card: KanbanCard;
  /** When its worker last called, or null if it never has since heartbeats began */
  lastSeen: string | null;
}

/**
 * Cards held (choosing, running, cancelling) by a worker silent for longer than `staleMs`. A worker
 * with no heartbeat row (it claimed before heartbeats existed) counts from its claim.
 */
export async function listStaleHeld(db: Queryable, staleMs: number): Promise<StaleHeldCard[]> {
  const { rows } = await db.query(
    `SELECT ${CARD_COLUMNS.replace(/^id,/, "c.id AS id,")}, w.last_seen AS worker_last_seen
     FROM kanban_cards c LEFT JOIN kanban_workers w ON w.worker_id = c.claimed_by
     WHERE c.run_state = ANY($1::text[])
       AND COALESCE(w.last_seen, c.claimed_at, c.updated_at) < now() - make_interval(secs => $2)
     ORDER BY c.claimed_at`,
    [FOLDER_HOLDING_STATES, staleMs / 1000],
  );
  return rows.map((row) => {
    const { worker_last_seen, ...card } = row as Record<string, unknown>;
    return {
      card: toCard(card),
      lastSeen: worker_last_seen instanceof Date ? worker_last_seen.toISOString() : null,
    };
  });
}
