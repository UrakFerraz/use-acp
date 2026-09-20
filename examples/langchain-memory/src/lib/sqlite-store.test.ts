import { beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "./sqlite-store.ts";

describe("SqliteStore", () => {
  let store: SqliteStore;

  beforeEach(() => {
    store = new SqliteStore(":memory:");
  });

  it("round-trips a value with timestamps", async () => {
    await store.put(["users", "u1"], "prefs", { theme: "dark", level: 3 });
    const item = await store.get(["users", "u1"], "prefs");
    expect(item?.value).toEqual({ theme: "dark", level: 3 });
    expect(item?.namespace).toEqual(["users", "u1"]);
    expect(item?.createdAt).toBeInstanceOf(Date);
  });

  it("returns null for a missing key", async () => {
    expect(await store.get(["users", "u1"], "nope")).toBeNull();
  });

  it("updates in place rather than duplicating", async () => {
    await store.put(["users", "u1"], "prefs", { theme: "dark" });
    await store.put(["users", "u1"], "prefs", { theme: "light" });
    expect((await store.search(["users", "u1"])).length).toBe(1);
    expect((await store.get(["users", "u1"], "prefs"))?.value).toEqual({ theme: "light" });
  });

  it("deletes", async () => {
    await store.put(["users", "u1"], "prefs", { theme: "dark" });
    await store.delete(["users", "u1"], "prefs");
    expect(await store.get(["users", "u1"], "prefs")).toBeNull();
  });

  it("searches by namespace prefix without bleeding into sibling namespaces", async () => {
    await store.put(["users", "u1"], "a", { n: 1 });
    await store.put(["users", "u2"], "b", { n: 2 });
    await store.put(["users-archive", "u1"], "c", { n: 3 });

    expect((await store.search(["users"])).length).toBe(2);
    expect((await store.search(["users", "u1"])).length).toBe(1);
    expect((await store.search([])).length).toBe(3);
  });

  it("filters on exact values, operators and nested paths", async () => {
    await store.put(["facts"], "a", { kind: "preference", score: 5, meta: { lang: "en" } });
    await store.put(["facts"], "b", { kind: "project", score: 2, meta: { lang: "it" } });

    expect((await store.search(["facts"], { filter: { kind: "preference" } })).length).toBe(1);
    expect((await store.search(["facts"], { filter: { score: { $gte: 3 } } })).length).toBe(1);
    expect((await store.search(["facts"], { filter: { score: { $lt: 10 } } })).length).toBe(2);
    expect((await store.search(["facts"], { filter: { "meta.lang": "it" } })).length).toBe(1);
    expect((await store.search(["facts"], { filter: { kind: { $ne: "project" } } })).length).toBe(
      1,
    );
  });

  it("paginates", async () => {
    for (let index = 0; index < 5; index += 1) {
      await store.put(["items"], `k${index}`, { index });
    }
    expect((await store.search(["items"], { limit: 2 })).length).toBe(2);
    expect((await store.search(["items"], { limit: 2, offset: 4 })).length).toBe(1);
  });

  it("lists namespaces with depth and match conditions", async () => {
    await store.put(["users", "u1", "prefs"], "a", { n: 1 });
    await store.put(["users", "u2", "prefs"], "b", { n: 2 });
    await store.put(["docs", "guide"], "c", { n: 3 });

    expect(await store.listNamespaces({ maxDepth: 1 })).toEqual([["docs"], ["users"]]);
    expect(await store.listNamespaces({ prefix: ["users"] })).toEqual([
      ["users", "u1", "prefs"],
      ["users", "u2", "prefs"],
    ]);
    expect(await store.listNamespaces({ suffix: ["prefs"] })).toHaveLength(2);
  });

  it("rejects namespace labels it cannot encode", async () => {
    await expect(store.put(["users", ""], "a", { n: 1 })).rejects.toThrow(/empty/i);
    const withSeparator = `a${String.fromCharCode(0x1f)}b`;
    await expect(store.put(["users", withSeparator], "a", { n: 1 })).rejects.toThrow(/reserved/i);
  });

  it("says plainly that semantic search is unsupported", async () => {
    await expect(store.search(["facts"], { query: "anything" })).rejects.toThrow(/vector index/i);
  });

  it("does not treat SQL LIKE wildcards in a namespace as wildcards", async () => {
    await store.put(["a%b"], "k", { n: 1 });
    await store.put(["axxb"], "k", { n: 2 });
    const found = await store.search(["a%b"]);
    expect(found).toHaveLength(1);
    expect(found[0]?.value).toEqual({ n: 1 });
  });
});
