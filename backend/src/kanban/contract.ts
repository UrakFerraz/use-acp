import { z } from "zod";

/**
 * The kanban's wire types, shared by the backend, the demo board and the kanban worker (see
 * demo/KANBAN-PLAN.md). Zero node-runtime imports, so the browser bundle can use it too.
 */

export const KANBAN_COLUMNS = ["backlog", "in_progress", "review", "done"] as const;
export type KanbanColumn = (typeof KANBAN_COLUMNS)[number];

export const RUN_STATES = [
  "idle",
  "pending",
  "choosing",
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelling",
  "cancelled",
] as const;
export type RunState = (typeof RUN_STATES)[number];

/** A card in one of these is waiting for, or doing, a factory run. */
export const ACTIVE_RUN_STATES: readonly RunState[] = [
  "pending",
  "queued",
  "choosing",
  "running",
  "cancelling",
];
/** A card in one of these holds its folder: no other card runs there meanwhile. */
export const FOLDER_HOLDING_STATES: readonly RunState[] = ["choosing", "running", "cancelling"];

export const PRIORITIES = ["low", "medium", "high"] as const;
export type KanbanPriority = (typeof PRIORITIES)[number];

/**
 * The factory's ADW ids. The backend cannot import demo/software-factory-acp, so they are listed
 * here; demo/lib/kanban/contract.test.ts checks they match `ADWS` in adw-catalog.ts.
 */
export const KANBAN_ADW_IDS = [
  "prompt",
  "scout",
  "plan",
  "build",
  "build_review",
  "build_test",
  "document",
  "plan_build",
  "plan_build_test",
  "plan_build_test_quality",
  "quality",
  "simple_sdlc",
  "ds_component",
  "ds_landing",
  "hello_world",
  "lp_release",
  "lp_content",
  "lp_change",
  "lp_deps",
] as const;
export type KanbanAdwId = (typeof KANBAN_ADW_IDS)[number];

export interface KanbanCard {
  id: string;
  title: string;
  description: string;
  priority: KanbanPriority;
  /** YYYY-MM-DD */
  due_date: string | null;
  labels: string[];
  /** Absolute path the factory session opens in */
  folder: string;
  column_id: KanbanColumn;
  position: number;
  adw_override: KanbanAdwId | null;
  config_id: string;
  run_state: RunState;
  chosen_adw: KanbanAdwId | null;
  choice_reason: string | null;
  acp_session_id: string | null;
  adw_run_id: string | null;
  error: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  requested_at: string | null;
  retry_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface KanbanActivity {
  id: number;
  card_id: string;
  at: string;
  kind: string;
  text: string;
}

export interface KanbanCardsResponse {
  cards: KanbanCard[];
}
export interface KanbanCardResponse {
  card: KanbanCard;
}
export interface KanbanActivityResponse {
  activity: KanbanActivity[];
}
/** The worker's claim: a card to work on, or null when nothing is ready */
export interface KanbanClaimResponse {
  card: KanbanCard | null;
}

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

const folderSchema = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .refine((dir) => dir.startsWith("/"), "Must be an absolute path");

const labelsSchema = z.array(z.string().trim().min(1).max(50)).max(20);
const adwSchema = z.enum(KANBAN_ADW_IDS);
const configSchema = z.string().trim().min(1).max(200);

export const createCardSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(20_000).default(""),
  priority: z.enum(PRIORITIES).default("medium"),
  due_date: z.iso.date().nullish(),
  labels: labelsSchema.default([]),
  folder: folderSchema,
  adw_override: adwSchema.nullish(),
  config_id: configSchema.default("claude"),
});
export type CreateCardBody = z.input<typeof createCardSchema>;

export const updateCardSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    description: z.string().max(20_000),
    priority: z.enum(PRIORITIES),
    due_date: z.iso.date().nullable(),
    labels: labelsSchema,
    folder: folderSchema,
    adw_override: adwSchema.nullable(),
    config_id: configSchema,
  })
  .partial();
export type UpdateCardBody = z.input<typeof updateCardSchema>;

export const moveCardSchema = z.object({
  column_id: z.enum(KANBAN_COLUMNS),
  /** Where in the column; leave it out to go last */
  position: z.number().finite().optional(),
});
export type MoveCardBody = z.input<typeof moveCardSchema>;

/** Retry, optionally with the ADW to run this time (what "Pick ADW" sends) */
export const retryCardSchema = z.object({ adw_override: adwSchema.optional() });
export type RetryCardBody = z.input<typeof retryCardSchema>;

export const claimSchema = z.object({ worker_id: z.string().trim().min(1).max(200) });

/** What the worker may report: the states a run moves through once a card is claimed */
export const WORKER_STATES = ["running", "queued", "succeeded", "failed", "cancelled"] as const;
export type WorkerState = (typeof WORKER_STATES)[number];

export const workerStateSchema = z.object({
  worker_id: z.string().trim().min(1).max(200),
  run_state: z.enum(WORKER_STATES),
  chosen_adw: adwSchema.optional(),
  choice_reason: z.string().max(5_000).optional(),
  acp_session_id: z.string().max(200).optional(),
  adw_run_id: z.string().max(200).optional(),
  error: z.string().max(10_000).optional(),
  /** queued only: how long before the card may be claimed again */
  retry_after_ms: z.number().int().min(0).max(3_600_000).optional(),
});
export type WorkerStateBody = z.input<typeof workerStateSchema>;
