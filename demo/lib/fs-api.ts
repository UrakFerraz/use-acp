import type { ListFolderResponse, ResolveFolderResponse } from "../../backend/src/contract.ts";

export const FS_BASE = "/api/fs";

export class FsApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "FsApiError";
    this.status = status;
  }
}

export interface FsClient {
  resolve(path: string, signal?: AbortSignal): Promise<ResolveFolderResponse>;
  list(
    path: string,
    options?: { hidden?: boolean },
    signal?: AbortSignal,
  ): Promise<ListFolderResponse>;
}

/** The message the backend gave, else a generic one: an error body may not be JSON at all. */
async function messageOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      message?: string;
      issues?: Array<{ message?: string }>;
    };
    return body.message ?? body.issues?.[0]?.message ?? `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

/**
 * Reads the backend's view of the filesystem, which is the machine the agents run on. A network
 * failure rejects with the fetch's own TypeError, and any other failure with an FsApiError, so a
 * caller can tell "the backend is not there" from "the backend said no".
 */
export function createFsClient(
  options: { baseUrl?: string; fetchImpl?: typeof fetch } = {},
): FsClient {
  const { baseUrl = FS_BASE, fetchImpl = (...args) => fetch(...args) } = options;

  async function get<T>(route: string, params: Record<string, string>, signal?: AbortSignal) {
    const response = await fetchImpl(`${baseUrl}${route}?${new URLSearchParams(params)}`, {
      signal,
    });
    if (!response.ok) throw new FsApiError(response.status, await messageOf(response));
    return (await response.json()) as T;
  }

  return {
    resolve: (path, signal) => get<ResolveFolderResponse>("/resolve", { path }, signal),
    list: (path, { hidden = false } = {}, signal) =>
      get<ListFolderResponse>("/list", { path, ...(hidden ? { hidden: "1" } : {}) }, signal),
  };
}

let shared: FsClient | null = null;

export function getFsClient(): FsClient {
  shared ??= createFsClient();
  return shared;
}
