import type { FactoryRunDetail } from "../../backend/src/contract.ts";
import type {
  KanbanCard,
  KanbanCardResponse,
  KanbanCardsResponse,
  KanbanClaimResponse,
  WorkerStateBody,
} from "../../backend/src/kanban/contract.ts";

/** The worker's side of the backend: /api/kanban/worker/* and the factory's run records. */
export interface WorkerApi {
  claim(): Promise<KanbanCard | null>;
  report(cardId: string, body: Omit<WorkerStateBody, "worker_id">): Promise<KanbanCard>;
  /** Cards this worker holds (choosing, running, cancelling) */
  held(): Promise<KanbanCard[]>;
  /** Cards this worker should cancel */
  cancels(): Promise<KanbanCard[]>;
  /** A factory run's record, or null when the backend has none */
  factoryRun(adwRunId: string): Promise<FactoryRunDetail | null>;
}

export class WorkerApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "WorkerApiError";
    this.status = status;
    this.code = code;
  }
}

export function createWorkerApi(apiBase: string, workerId: string): WorkerApi {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${apiBase}${path}`, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw new WorkerApiError(
        response.status,
        String(payload.error ?? "error"),
        String(payload.message ?? `${method} ${path} failed: ${response.status}`),
      );
    }
    return payload as T;
  }
  const query = `?worker_id=${encodeURIComponent(workerId)}`;

  return {
    claim: async () =>
      (await call<KanbanClaimResponse>("POST", "/kanban/worker/claim", { worker_id: workerId }))
        .card,
    report: async (cardId, body) =>
      (
        await call<KanbanCardResponse>(
          "POST",
          `/kanban/worker/cards/${encodeURIComponent(cardId)}/state`,
          { ...body, worker_id: workerId },
        )
      ).card,
    held: async () => (await call<KanbanCardsResponse>("GET", `/kanban/worker/held${query}`)).cards,
    cancels: async () =>
      (await call<KanbanCardsResponse>("GET", `/kanban/worker/cancels${query}`)).cards,
    async factoryRun(adwRunId) {
      try {
        return await call<FactoryRunDetail>("GET", `/factory/runs/${encodeURIComponent(adwRunId)}`);
      } catch (error) {
        if (error instanceof WorkerApiError && error.status === 404) return null;
        throw error;
      }
    },
  };
}
