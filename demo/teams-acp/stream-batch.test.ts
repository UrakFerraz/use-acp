import { describe, expect, it, vi } from "vitest";
import { TextBatcher } from "./stream-batch.ts";

describe("TextBatcher", () => {
  it("coalesces chunks into one update per key", () => {
    vi.useFakeTimers();
    const emitted: Array<[string, string]> = [];
    const batcher = new TextBatcher((key, text) => emitted.push([key, text]), 300);

    batcher.push("a", "Hel");
    batcher.push("a", "lo");
    batcher.push("b", "Hi");
    expect(emitted).toEqual([]);

    vi.advanceTimersByTime(300);
    expect(emitted).toEqual([
      ["a", "Hello"],
      ["b", "Hi"],
    ]);
    vi.useRealTimers();
  });

  it("starts a fresh window after each flush", () => {
    vi.useFakeTimers();
    const emitted: string[] = [];
    const batcher = new TextBatcher((_key, text) => emitted.push(text), 300);

    batcher.push("a", "one");
    vi.advanceTimersByTime(300);
    batcher.push("a", "two");
    vi.advanceTimersByTime(300);
    expect(emitted).toEqual(["one", "two"]);
    vi.useRealTimers();
  });

  it("flushes a key on demand, so a finished task loses nothing", () => {
    vi.useFakeTimers();
    const emitted: string[] = [];
    const batcher = new TextBatcher((_key, text) => emitted.push(text), 300);

    batcher.push("a", "tail");
    batcher.flush("a");
    expect(emitted).toEqual(["tail"]);

    // The pending timer must not fire a second, empty update
    vi.advanceTimersByTime(300);
    expect(emitted).toEqual(["tail"]);
    vi.useRealTimers();
  });

  it("ignores empty text and flushes everything at once", () => {
    vi.useFakeTimers();
    const emitted: Array<[string, string]> = [];
    const batcher = new TextBatcher((key, text) => emitted.push([key, text]), 300);

    batcher.push("a", "");
    batcher.flush("a");
    expect(emitted).toEqual([]);

    batcher.push("a", "x");
    batcher.push("b", "y");
    batcher.flushAll();
    expect(emitted).toEqual([
      ["a", "x"],
      ["b", "y"],
    ]);
    vi.useRealTimers();
  });
});
