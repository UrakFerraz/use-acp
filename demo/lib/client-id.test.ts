import { describe, expect, test } from "vitest";
import { getClientId } from "./client-id.js";

function memory(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

describe("getClientId", () => {
  test("makes an id once and keeps returning it", () => {
    const store = memory();
    const first = getClientId(store, () => "abc-123");
    expect(first).toBe("abc-123");
    expect(store.data["acp-demo:client-id"]).toBe("abc-123");
    expect(getClientId(store, () => "other")).toBe("abc-123");
  });

  test("replaces a stored id a bridge would refuse", () => {
    const store = memory({ "acp-demo:client-id": "has spaces!" });
    expect(getClientId(store, () => "fresh-1")).toBe("fresh-1");
  });

  test("blocked storage does not throw", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(getClientId(broken, () => "x1")).toBe("x1");
    expect(getClientId(null, () => "y2")).toBe("y2");
  });
});
