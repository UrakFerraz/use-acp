import { createClient, type RedisClientType } from "redis";
import type { CheckpointBackend } from "./checkpoint-backend.ts";

export type RedisCheckpointBackendOptions = {
  /** Defaults to `REDIS_URL`, then `redis://127.0.0.1:6379`. */
  url?: string;
  /** Hash key the threads live under. Namespace this per application. */
  key?: string;
  /** Seconds after which the whole hash expires. Omit to keep it forever. */
  ttlSeconds?: number;
};

/**
 * Redis-backed checkpoint storage. All threads live in one hash, field = thread id, so
 * listing threads is `HKEYS` and dropping one is `HDEL`.
 *
 * Redis is the right backend when several processes serve the same conversation — a SQLite
 * file is local to one machine. Set `ttlSeconds` to let abandoned sessions expire on their
 * own, which is the usual reason to reach for Redis for *short-term* memory specifically.
 */
export class RedisCheckpointBackend implements CheckpointBackend {
  readonly #client: RedisClientType;
  readonly #key: string;
  readonly #ttlSeconds: number | undefined;
  #connected = false;

  constructor(options: RedisCheckpointBackendOptions = {}) {
    const url = options.url ?? process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
    this.#client = createClient({ url }) as RedisClientType;
    this.#key = options.key ?? "langchain:checkpoints";
    this.#ttlSeconds = options.ttlSeconds;
  }

  /** Connect on first use so constructing a backend never throws. */
  async #connect(): Promise<RedisClientType> {
    if (!this.#connected) {
      await this.#client.connect();
      this.#connected = true;
    }
    return this.#client;
  }

  async read(threadId: string): Promise<string | null> {
    const client = await this.#connect();
    return (await client.hGet(this.#key, threadId)) ?? null;
  }

  async write(threadId: string, payload: string): Promise<void> {
    const client = await this.#connect();
    await client.hSet(this.#key, threadId, payload);
    if (this.#ttlSeconds !== undefined) await client.expire(this.#key, this.#ttlSeconds);
  }

  async remove(threadId: string): Promise<void> {
    const client = await this.#connect();
    await client.hDel(this.#key, threadId);
  }

  async listThreads(): Promise<string[]> {
    const client = await this.#connect();
    return client.hKeys(this.#key);
  }

  async close(): Promise<void> {
    if (this.#connected) {
      await this.#client.quit();
      this.#connected = false;
    }
  }
}

/**
 * True when a Redis server answers at `url`. The Redis example and its test call this first
 * and skip themselves rather than failing when no server is running.
 */
export async function redisAvailable(url = process.env.REDIS_URL): Promise<boolean> {
  const client = createClient({
    url: url ?? "redis://127.0.0.1:6379",
    // A probe must answer quickly. Without these the client retries with backoff and the
    // caller waits for a server that is never coming.
    socket: { connectTimeout: 500, reconnectStrategy: false },
  });
  client.on("error", () => {});
  try {
    await client.connect();
    await client.ping();
    return true;
  } catch {
    return false;
  } finally {
    try {
      client.destroy();
    } catch {
      // Never connected; nothing to tear down.
    }
  }
}
