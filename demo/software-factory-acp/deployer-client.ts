/**
 * The launchpad deployer (deploy/deployer/server.mjs) as lp_release sees it. In production the
 * factory runs in aos-app, which reaches the deployer on the internal network aos-lp with
 * DEPLOYER_TOKEN; anywhere else the deployer is absent and a release stops at its preflight.
 */

export interface DeployerStatus {
  running: { next?: string; strapi?: string };
  envTag?: string;
  job?: { id: string; action: string };
}

export interface DeployerJob {
  id: string;
  action: string;
  state: "running" | "ok" | "rolled-back" | "failed";
  log: string[];
}

export interface ImagesReady {
  ready: boolean;
  next: boolean;
  strapi: boolean;
}

/** One line of the deployer's history (newest last) */
export interface DeployerHistoryEntry {
  at: string;
  action: string;
  tag?: string;
  /** the tag running before a deploy or rollback */
  from?: string;
  result: string;
}

export interface Deployer {
  readonly url: string;
  status(): Promise<DeployerStatus>;
  history(): Promise<DeployerHistoryEntry[]>;
  images(tag: string): Promise<ImagesReady>;
  /** Starts a deploy; resolves with the finished job (the deployer smoke tests and rolls back) */
  deploy(tag: string, onLine?: (line: string) => void, signal?: AbortSignal): Promise<DeployerJob>;
  rollback(
    tag: string,
    onLine?: (line: string) => void,
    signal?: AbortSignal,
  ): Promise<DeployerJob>;
}

export class DeployerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeployerError";
  }
}

export type Fetch = typeof fetch;

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new Error("aborted"));
      },
      { once: true },
    );
  });

/** The deployer over HTTP. `pollMs` is how often a running job is read again. */
export function httpDeployer(
  url: string,
  token: string,
  opts: { fetch?: Fetch; pollMs?: number } = {},
): Deployer {
  const doFetch = opts.fetch ?? fetch;
  const pollMs = opts.pollMs ?? 5000;

  async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${url}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (error) {
      throw new DeployerError(
        `the deployer at ${url} does not answer (${error instanceof Error ? error.message : String(error)})`,
      );
    }
    const text = await res.text();
    if (!res.ok)
      throw new DeployerError(
        `deployer ${method} ${path}: ${res.status} ${text.trim().slice(0, 300)}`,
      );
    return JSON.parse(text) as T;
  }

  async function follow(
    id: string,
    onLine: ((line: string) => void) | undefined,
    signal: AbortSignal | undefined,
  ): Promise<DeployerJob> {
    let seen = 0;
    for (;;) {
      const job = await api<DeployerJob>("GET", `/jobs/${id}`);
      for (const line of job.log.slice(seen)) onLine?.(line);
      seen = job.log.length;
      if (job.state !== "running") return job;
      await sleep(pollMs, signal);
    }
  }

  async function start(
    path: string,
    body: unknown,
    onLine?: (line: string) => void,
    signal?: AbortSignal,
  ) {
    const { id } = await api<{ id: string }>("POST", path, body);
    return follow(id, onLine, signal);
  }

  return {
    url,
    status: () => api<DeployerStatus>("GET", "/status"),
    history: () => api<DeployerHistoryEntry[]>("GET", "/history"),
    images: (tag) => api<ImagesReady>("GET", `/images/${tag}`),
    deploy: (tag, onLine, signal) => start("/deploy", { tag }, onLine, signal),
    rollback: (tag, onLine, signal) => start("/rollback", { tag }, onLine, signal),
  };
}

/** The deployer from the factory's environment, or undefined when DEPLOYER_TOKEN is not set. */
export function deployerFromEnv(
  env: Record<string, string | undefined> = process.env,
): Deployer | undefined {
  const token = env.DEPLOYER_TOKEN;
  if (!token) return undefined;
  return httpDeployer(env.DEPLOYER_URL || "http://aos-deployer:8080", token);
}
