/**
 * Coalesces a teammate's streamed text into occasional updates. A member can emit dozens of
 * small chunks a second, and every one of them would otherwise be its own ACP notification.
 */
export class TextBatcher {
  readonly delayMs: number;
  #buffers = new Map<string, string>();
  #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #emit: (key: string, text: string) => void;

  constructor(emit: (key: string, text: string) => void, delayMs = 300) {
    this.#emit = emit;
    this.delayMs = delayMs;
  }

  push(key: string, text: string): void {
    if (!text) return;
    this.#buffers.set(key, (this.#buffers.get(key) ?? "") + text);
    if (this.#timers.has(key)) return;
    this.#timers.set(
      key,
      setTimeout(() => {
        this.#timers.delete(key);
        this.flush(key);
      }, this.delayMs),
    );
  }

  /** Sends whatever is buffered for one key right away, e.g. when its task ends. */
  flush(key: string): void {
    const timer = this.#timers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.#timers.delete(key);
    }
    const text = this.#buffers.get(key);
    this.#buffers.delete(key);
    if (text) this.#emit(key, text);
  }

  flushAll(): void {
    for (const key of [...this.#buffers.keys()]) this.flush(key);
  }
}
