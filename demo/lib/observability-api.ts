import type {
  ContextKind,
  ContextsResponse,
  ContextTimelineResponse,
  FiltersResponse,
  GroupBy,
  SessionsResponse,
  SummaryResponse,
  TurnsResponse,
} from "../../backend/src/contract.ts";
import {
  createObservabilityReporter,
  type ObservabilityReporter,
} from "./observability-reporter.ts";

export {
  createObservabilityReporter,
  EVENTS_ENDPOINT,
  type ObservabilityReporter,
  type ObservabilityReporterOptions,
} from "./observability-reporter.ts";

let shared: ObservabilityReporter | null = null;

/** The one reporter the demo shares, created on first use so importing this module has no effect. */
export function getObservabilityReporter(): ObservabilityReporter {
  shared ??= createObservabilityReporter();
  return shared;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export const OBSERVABILITY_BASE = "/api/observability";

/** The filters every read accepts. Empty values are left out rather than sent. */
export interface ObservabilityFilters {
  from?: string;
  to?: string;
  agentId?: string;
  model?: string;
  sessionId?: string;
  harness?: string;
  vendor?: string;
  effort?: string;
  contextId?: string;
  contextKind?: ContextKind;
}

export class ObservabilityApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ObservabilityApiError";
    this.status = status;
  }
}

export interface ObservabilityClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface ObservabilityClient {
  summary(
    groupBy: GroupBy,
    filters?: ObservabilityFilters & { limit?: number },
    signal?: AbortSignal,
  ): Promise<SummaryResponse>;
  sessions(
    filters?: ObservabilityFilters & { limit?: number },
    signal?: AbortSignal,
  ): Promise<SessionsResponse>;
  turns(
    filters?: ObservabilityFilters & { limit?: number; before?: string },
    signal?: AbortSignal,
  ): Promise<TurnsResponse>;
  filters(signal?: AbortSignal): Promise<FiltersResponse>;
  /** One view per context window matching the filters; typically `{ sessionId }` */
  contexts(
    filters?: ObservabilityFilters & { limit?: number },
    signal?: AbortSignal,
  ): Promise<ContextsResponse>;
  /** A context's snapshots and turns, oldest first; pass `nextCursor` as `after` for more */
  contextTimeline(
    contextId: string,
    page?: { limit?: number; after?: string },
    signal?: AbortSignal,
  ): Promise<ContextTimelineResponse>;
}

function queryString(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/**
 * Typed reads over GET /api/observability/*. A network failure rejects with the fetch's own
 * TypeError and a non-2xx with an ObservabilityApiError; callers treat both as "the backend is
 * not there" and fall back to what the tab holds in memory.
 */
export function createObservabilityClient(
  options: ObservabilityClientOptions = {},
): ObservabilityClient {
  const { baseUrl = OBSERVABILITY_BASE, fetchImpl = (...args) => fetch(...args) } = options;

  async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await fetchImpl(`${baseUrl}${path}`, { signal });
    if (!response.ok) {
      throw new ObservabilityApiError(response.status, `GET ${path} failed: ${response.status}`);
    }
    return (await response.json()) as T;
  }

  return {
    summary: (groupBy, filters = {}, signal) =>
      get(`/summary${queryString({ ...filters, groupBy })}`, signal),
    sessions: (filters = {}, signal) => get(`/sessions${queryString({ ...filters })}`, signal),
    turns: (filters = {}, signal) => get(`/turns${queryString({ ...filters })}`, signal),
    filters: (signal) => get("/filters", signal),
    contexts: (filters = {}, signal) => get(`/contexts${queryString({ ...filters })}`, signal),
    contextTimeline: (contextId, page = {}, signal) =>
      get(`/contexts/${encodeURIComponent(contextId)}/timeline${queryString(page)}`, signal),
  };
}

let sharedClient: ObservabilityClient | null = null;

export function getObservabilityClient(): ObservabilityClient {
  sharedClient ??= createObservabilityClient();
  return sharedClient;
}
