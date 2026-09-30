import type {
  FactoryEnvelopesResponse,
  FactoryEventsPage,
  FactoryGatesResponse,
  FactoryPromptsResponse,
  FactoryRunDetail,
  FactoryRunsResponse,
} from "../../backend/src/contract.ts";

export const FACTORY_BASE = "/api/factory";

/** The filters `runs()` accepts. Empty values are left out rather than sent. */
export interface FactoryRunFilters {
  status?: "running" | "success" | "fail" | "cancelled";
  acpSessionId?: string;
  includeArchived?: boolean;
  before?: string;
  limit?: number;
}

export interface FactoryEventsFilters {
  after?: number;
  limit?: number;
  phaseId?: string;
}

export class FactoryApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "FactoryApiError";
    this.status = status;
  }
}

export interface FactoryClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface FactoryClient {
  runs(filters?: FactoryRunFilters, signal?: AbortSignal): Promise<FactoryRunsResponse>;
  run(adwId: string, signal?: AbortSignal): Promise<FactoryRunDetail | null>;
  events(
    adwId: string,
    filters?: FactoryEventsFilters,
    signal?: AbortSignal,
  ): Promise<FactoryEventsPage>;
  envelopes(
    adwId: string,
    filters?: { phaseId?: string },
    signal?: AbortSignal,
  ): Promise<FactoryEnvelopesResponse>;
  gates(
    adwId: string,
    filters?: { phaseId?: string },
    signal?: AbortSignal,
  ): Promise<FactoryGatesResponse>;
  /** The compiled prompts of one phase's agent call */
  prompts(adwId: string, phaseId: string, signal?: AbortSignal): Promise<FactoryPromptsResponse>;
  archive(adwId: string, archived: boolean): Promise<{ adwId: string; archived: boolean }>;
}

// Duplicated from observability-api.ts's private helper of the same name and shape: that module
// does not export it, and this one is small enough not to be worth a shared util for.
function queryString(params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/**
 * Typed reads over GET /api/factory/*. A network failure rejects with the fetch's own TypeError
 * and a non-2xx (other than the 404s `run`/`events`/etc. turn into null-ish results) rejects with
 * a FactoryApiError; callers treat both as "the backend is not there".
 */
export function createFactoryClient(options: FactoryClientOptions = {}): FactoryClient {
  const { baseUrl = FACTORY_BASE, fetchImpl = (...args) => fetch(...args) } = options;

  async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await fetchImpl(`${baseUrl}${path}`, { signal });
    if (!response.ok) {
      throw new FactoryApiError(response.status, `GET ${path} failed: ${response.status}`);
    }
    return (await response.json()) as T;
  }

  return {
    runs: (filters = {}, signal) => get(`/runs${queryString({ ...filters })}`, signal),

    async run(adwId, signal) {
      const response = await fetchImpl(`${baseUrl}/runs/${encodeURIComponent(adwId)}`, { signal });
      if (response.status === 404) return null;
      if (!response.ok) {
        throw new FactoryApiError(response.status, `GET /runs/${adwId} failed: ${response.status}`);
      }
      return (await response.json()) as FactoryRunDetail;
    },

    events: (adwId, filters = {}, signal) =>
      get(`/runs/${encodeURIComponent(adwId)}/events${queryString({ ...filters })}`, signal),

    envelopes: (adwId, filters = {}, signal) =>
      get(`/runs/${encodeURIComponent(adwId)}/envelopes${queryString({ ...filters })}`, signal),

    gates: (adwId, filters = {}, signal) =>
      get(`/runs/${encodeURIComponent(adwId)}/gates${queryString({ ...filters })}`, signal),

    prompts: (adwId, phaseId, signal) =>
      get(
        `/runs/${encodeURIComponent(adwId)}/phases/${encodeURIComponent(phaseId)}/prompts`,
        signal,
      ),

    async archive(adwId, archived) {
      const response = await fetchImpl(`${baseUrl}/runs/${encodeURIComponent(adwId)}/archive`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ archived }),
      });
      if (!response.ok) {
        throw new FactoryApiError(
          response.status,
          `POST /runs/${adwId}/archive failed: ${response.status}`,
        );
      }
      return (await response.json()) as { adwId: string; archived: boolean };
    },
  };
}

let sharedClient: FactoryClient | null = null;

export function getFactoryClient(): FactoryClient {
  sharedClient ??= createFactoryClient();
  return sharedClient;
}
