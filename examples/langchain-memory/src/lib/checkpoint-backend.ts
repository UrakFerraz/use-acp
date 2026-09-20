/**
 * Storage seam for {@link PersistentSaver}. One thread's checkpoints are one opaque payload,
 * so a backend only has to know how to read, write and drop a string by thread id.
 *
 * Implementations: {@link SqliteCheckpointBackend}, {@link RedisCheckpointBackend}.
 */
export interface CheckpointBackend {
  /** The stored payload for `threadId`, or null when the thread has never been saved. */
  read(threadId: string): Promise<string | null>;
  /** Replace the payload for `threadId`. */
  write(threadId: string, payload: string): Promise<void>;
  /** Drop everything stored for `threadId`. */
  remove(threadId: string): Promise<void>;
  /** Every thread id the backend holds, used when listing checkpoints across threads. */
  listThreads(): Promise<string[]>;
  /** Release the underlying handle (file, socket). */
  close(): Promise<void>;
}
