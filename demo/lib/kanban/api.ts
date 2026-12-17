import type {
  CreateCardBody,
  KanbanActivityResponse,
  KanbanAdwId,
  KanbanCard,
  KanbanCardResponse,
  KanbanCardsResponse,
  MoveCardBody,
  UpdateCardBody,
} from "../../../backend/src/kanban/contract.ts";

export const KANBAN_BASE = "/api/kanban";

/** A refusal from the backend, with its code (still_cancelling, run_active, ...) and message */
export class KanbanApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "KanbanApiError";
    this.status = status;
    this.code = code;
  }
}

export interface KanbanClient {
  cards(signal?: AbortSignal): Promise<KanbanCard[]>;
  create(body: CreateCardBody): Promise<KanbanCard>;
  update(id: string, body: UpdateCardBody): Promise<KanbanCard>;
  remove(id: string): Promise<void>;
  move(id: string, body: MoveCardBody): Promise<KanbanCard>;
  /** Retries a failed or cancelled card, optionally with the ADW to run this time */
  retry(id: string, adwOverride?: KanbanAdwId): Promise<KanbanCard>;
  /** "Aprovar e publicar": puts the card's launchpad branch in production (lp_release) */
  release(id: string): Promise<KanbanCard>;
  /** "Reverter": undoes the card's release (lp_revert) */
  revert(id: string): Promise<KanbanCard>;
  activity(id: string, signal?: AbortSignal): Promise<KanbanActivityResponse["activity"]>;
}

export interface KanbanClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

/** The board's side of /api/kanban. A non-2xx rejects with a KanbanApiError naming the refusal. */
export function createKanbanClient(options: KanbanClientOptions = {}): KanbanClient {
  const { baseUrl = KANBAN_BASE, fetchImpl = (...args) => fetch(...args) } = options;

  async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal) {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      signal,
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const issues = Array.isArray(payload.issues)
        ? (payload.issues as Array<{ path: string; message: string }>)
            .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
            .join("; ")
        : undefined;
      throw new KanbanApiError(
        response.status,
        String(payload.error ?? "error"),
        String(payload.message ?? issues ?? `${method} ${path} failed: ${response.status}`),
      );
    }
    return payload as T;
  }

  const card = (id: string) => `/cards/${encodeURIComponent(id)}`;
  return {
    cards: async (signal) =>
      (await call<KanbanCardsResponse>("GET", "/cards", undefined, signal)).cards,
    create: async (body) => (await call<KanbanCardResponse>("POST", "/cards", body)).card,
    update: async (id, body) => (await call<KanbanCardResponse>("PATCH", card(id), body)).card,
    remove: async (id) => {
      await call("DELETE", card(id));
    },
    move: async (id, body) =>
      (await call<KanbanCardResponse>("POST", `${card(id)}/move`, body)).card,
    release: async (id) => (await call<KanbanCardResponse>("POST", `${card(id)}/release`, {})).card,
    revert: async (id) => (await call<KanbanCardResponse>("POST", `${card(id)}/revert`, {})).card,
    retry: async (id, adwOverride) =>
      (
        await call<KanbanCardResponse>(
          "POST",
          `${card(id)}/retry`,
          adwOverride ? { adw_override: adwOverride } : {},
        )
      ).card,
    activity: async (id, signal) =>
      (await call<KanbanActivityResponse>("GET", `${card(id)}/activity`, undefined, signal))
        .activity,
  };
}

let sharedClient: KanbanClient | null = null;

export function getKanbanClient(): KanbanClient {
  sharedClient ??= createKanbanClient();
  return sharedClient;
}
