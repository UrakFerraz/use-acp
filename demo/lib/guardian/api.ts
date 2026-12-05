import type {
  GuardianInterruptResult,
  GuardianKillResult,
  GuardianOverview,
  GuardianSettings,
} from "../../../backend/src/guardian/contract.ts";

export const GUARDIAN_BASE = "/api/guardian";

/** A refusal from the backend or from the hub behind it, with a message for a person */
export class GuardianApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GuardianApiError";
    this.status = status;
  }
}

export interface GuardianClient {
  overview(signal?: AbortSignal): Promise<GuardianOverview>;
  /** Every hub scans now, instead of at its next minute */
  scan(): Promise<GuardianOverview>;
  kill(port: number, pid: number, startTicks: number): Promise<number[]>;
  interrupt(port: number, connection: string): Promise<string>;
  updateSettings(patch: Partial<GuardianSettings>): Promise<GuardianOverview>;
}

/** What each refusal from a hub means, in words */
const REASONS: Record<string, string> = {
  "not-watched": "The guardian doesn't watch that process (it may have restarted since)",
  gone: "That process has already ended",
  "unknown-connection": "That connection has closed",
  "no-turn": "That agent isn't running a turn",
};

export function createGuardianClient(
  options: { baseUrl?: string; fetchImpl?: typeof fetch } = {},
): GuardianClient {
  const { baseUrl = GUARDIAN_BASE, fetchImpl = (...args) => fetch(...args) } = options;

  async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal) {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      signal,
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const reason = typeof payload.reason === "string" ? REASONS[payload.reason] : undefined;
      const issues = Array.isArray(payload.issues)
        ? (payload.issues as Array<{ path: string; message: string }>)
            .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
            .join("; ")
        : undefined;
      throw new GuardianApiError(
        response.status,
        reason ??
          (typeof payload.message === "string" ? payload.message : undefined) ??
          issues ??
          `${method} ${path} failed: ${response.status}`,
      );
    }
    return payload as T;
  }

  return {
    overview: (signal) => call<GuardianOverview>("GET", "", undefined, signal),
    scan: () => call<GuardianOverview>("POST", "/scan"),
    kill: async (port, pid, startTicks) => {
      const result = await call<GuardianKillResult>("POST", "/kill", { port, pid, startTicks });
      return result.ok ? result.pids : [];
    },
    interrupt: async (port, connection) => {
      const result = await call<GuardianInterruptResult>("POST", "/interrupt", {
        port,
        connection,
      });
      return result.ok ? result.sessionId : "";
    },
    updateSettings: (patch) => call<GuardianOverview>("PUT", "/settings", patch),
  };
}

let sharedClient: GuardianClient | null = null;

export function getGuardianClient(): GuardianClient {
  sharedClient ??= createGuardianClient();
  return sharedClient;
}
