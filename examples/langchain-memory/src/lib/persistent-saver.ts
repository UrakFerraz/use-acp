import type { RunnableConfig } from "@langchain/core/runnables";
import { MemorySaver } from "@langchain/langgraph";
import type {
  ChannelVersions,
  Checkpoint,
  CheckpointListOptions,
  CheckpointMetadata,
  CheckpointTuple,
  DeltaChannelHistory,
  PendingWrite,
  SerializerProtocol,
} from "@langchain/langgraph-checkpoint";
import type { CheckpointBackend } from "./checkpoint-backend.ts";

/**
 * `MemorySaver`'s two maps, with every `Uint8Array` base64-encoded so the whole thread is one
 * JSON document. `storage` is keyed thread → namespace → checkpoint id; `writes` is keyed by
 * `JSON.stringify([threadId, namespace, checkpointId])`, which is why the thread id can be
 * recovered from a write key by parsing it.
 */
type ThreadSnapshot = {
  storage: Record<string, Record<string, [string, string, string | null]>>;
  writes: Record<string, Record<string, [string, string, string]>>;
};

const encode = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const decode = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, "base64"));

function threadIdOf(config: RunnableConfig): string | undefined {
  const threadId = config.configurable?.thread_id;
  return typeof threadId === "string" ? threadId : undefined;
}

function threadIdOfWriteKey(key: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(key);
    return Array.isArray(parsed) && typeof parsed[0] === "string" ? parsed[0] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A LangGraph checkpointer — LangGraph's *short-term* memory — that survives a restart.
 *
 * It extends `MemorySaver` rather than reimplementing `BaseCheckpointSaver`, so all of the
 * subtle parts (pending writes, delta channels, parent chains, `pendingSends` migration) come
 * from LangGraph itself. The subclass only adds two things: hydrate a thread from the backend
 * before reading it, and flush the thread back after every write.
 *
 * Trade-off, stated plainly: a hydrated thread stays in memory for the life of the process,
 * and each write re-serializes that whole thread. That is fine for a chat session and wrong
 * for a high-traffic server — there, use `@langchain/langgraph-checkpoint-sqlite` or
 * `@langchain/langgraph-checkpoint-redis`, which write one row per checkpoint. This class
 * exists because those packages pull in a native `better-sqlite3` build, which this repo's
 * pnpm policy (`onlyBuiltDependencies: []`) does not allow.
 */
export class PersistentSaver extends MemorySaver {
  readonly #backend: CheckpointBackend;
  readonly #hydrated = new Set<string>();
  #hydratedAll = false;

  constructor(backend: CheckpointBackend, serde?: SerializerProtocol) {
    super(serde);
    this.#backend = backend;
  }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    await this.#hydrate(threadIdOf(config));
    return super.getTuple(config);
  }

  async *list(
    config: RunnableConfig,
    options?: CheckpointListOptions,
  ): AsyncGenerator<CheckpointTuple> {
    await this.#hydrate(threadIdOf(config));
    yield* super.list(config, options);
  }

  async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
    // Optional so the signature satisfies both `BaseCheckpointSaver` (4 args) and
    // `MemorySaver`, which narrows `put` to 3.
    _newVersions?: ChannelVersions,
  ): Promise<RunnableConfig> {
    const threadId = threadIdOf(config);
    await this.#hydrate(threadId);
    const next = await super.put(config, checkpoint, metadata);
    await this.#flush(threadId);
    return next;
  }

  async putWrites(config: RunnableConfig, writes: PendingWrite[], taskId: string): Promise<void> {
    const threadId = threadIdOf(config);
    await this.#hydrate(threadId);
    await super.putWrites(config, writes, taskId);
    await this.#flush(threadId);
  }

  async getDeltaChannelHistory(options: {
    config: RunnableConfig;
    channels: string[];
  }): Promise<Record<string, DeltaChannelHistory>> {
    await this.#hydrate(threadIdOf(options.config));
    return super.getDeltaChannelHistory(options);
  }

  async deleteThread(threadId: string): Promise<void> {
    await super.deleteThread(threadId);
    await this.#backend.remove(threadId);
    this.#hydrated.add(threadId);
  }

  /** Close the backend. The saver is unusable afterwards. */
  async close(): Promise<void> {
    await this.#backend.close();
  }

  /**
   * Pull a thread out of the backend and into `MemorySaver`'s maps, once per process.
   * A missing thread id means "every thread" — `list()` allows that.
   */
  async #hydrate(threadId: string | undefined): Promise<void> {
    if (threadId === undefined) {
      if (this.#hydratedAll) return;
      this.#hydratedAll = true;
      for (const id of await this.#backend.listThreads()) await this.#hydrate(id);
      return;
    }
    if (this.#hydrated.has(threadId)) return;
    this.#hydrated.add(threadId);

    const payload = await this.#backend.read(threadId);
    if (payload === null) return;
    const snapshot = JSON.parse(payload) as ThreadSnapshot;

    const namespaces: Record<
      string,
      Record<string, [Uint8Array, Uint8Array, string | undefined]>
    > = Object.create(null);
    for (const [namespace, checkpoints] of Object.entries(snapshot.storage)) {
      const restored: Record<string, [Uint8Array, Uint8Array, string | undefined]> =
        Object.create(null);
      for (const [checkpointId, [value, metadata, parentId]] of Object.entries(checkpoints)) {
        restored[checkpointId] = [decode(value), decode(metadata), parentId ?? undefined];
      }
      namespaces[namespace] = restored;
    }
    this.storage[threadId] = namespaces;

    for (const [key, taskWrites] of Object.entries(snapshot.writes)) {
      const restored: Record<string, [string, string, Uint8Array]> = Object.create(null);
      for (const [innerKey, [taskIdOfWrite, channel, value]] of Object.entries(taskWrites)) {
        restored[innerKey] = [taskIdOfWrite, channel, decode(value)];
      }
      this.writes[key] = restored;
    }
  }

  /** Re-serialize one thread's slice of both maps and hand it to the backend. */
  async #flush(threadId: string | undefined): Promise<void> {
    if (threadId === undefined) return;

    const storage: ThreadSnapshot["storage"] = {};
    for (const [namespace, checkpoints] of Object.entries(this.storage[threadId] ?? {})) {
      const encoded: Record<string, [string, string, string | null]> = {};
      for (const [checkpointId, [value, metadata, parentId]] of Object.entries(checkpoints)) {
        encoded[checkpointId] = [encode(value), encode(metadata), parentId ?? null];
      }
      storage[namespace] = encoded;
    }

    const writes: ThreadSnapshot["writes"] = {};
    for (const [key, taskWrites] of Object.entries(this.writes)) {
      if (threadIdOfWriteKey(key) !== threadId) continue;
      const encoded: Record<string, [string, string, string]> = {};
      for (const [innerKey, [taskIdOfWrite, channel, value]] of Object.entries(taskWrites)) {
        encoded[innerKey] = [taskIdOfWrite, channel, encode(value)];
      }
      writes[key] = encoded;
    }

    await this.#backend.write(
      threadId,
      JSON.stringify({ storage, writes } satisfies ThreadSnapshot),
    );
  }
}
