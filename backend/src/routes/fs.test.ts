import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Queryable } from "../db.ts";
import { request } from "../test-utils.ts";
import { isWithin } from "./fs.ts";

const db: Queryable = { query: async () => ({ rows: [], rowCount: 0 }) };

let base: string;
let root: string;
let outside: string;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "fs-root-")));
  root = join(base, "workspaces");
  outside = join(base, "elsewhere");
  mkdirSync(join(root, "app", "src"), { recursive: true });
  mkdirSync(outside);
  symlinkSync(outside, join(root, "escape"));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

const get = (path: string, fsRoot: string | null) =>
  request(db, path, undefined, { fsRoot, newioEnabled: false });

describe("isWithin", () => {
  test("the root itself and what is under it, nothing beside or above it", () => {
    expect(isWithin("/workspaces", "/workspaces")).toBe(true);
    expect(isWithin("/workspaces", "/workspaces/app/src")).toBe(true);
    expect(isWithin("/workspaces", "/workspaces-old")).toBe(false);
    expect(isWithin("/workspaces", "/")).toBe(false);
    expect(isWithin("/workspaces", "/workspaces/../etc")).toBe(false);
  });
});

describe("/api/fs with a root", () => {
  test("~ is the root, and the picker goes no higher", async () => {
    const { status, body } = await get(`/api/fs/list?path=~`, root);
    expect(status).toBe(200);
    expect(body.path).toBe(root);
    expect(body.home).toBe(root);
    expect(body.parent).toBeNull();
    expect((body.entries as Array<{ name: string }>).map((e) => e.name)).toEqual(["app", "escape"]);
  });

  test("lists and resolves folders under the root", async () => {
    expect((await get(`/api/fs/list?path=${join(root, "app")}`, root)).status).toBe(200);
    const { body } = await get(`/api/fs/resolve?path=${join(root, "app", "src")}`, root);
    expect(body).toMatchObject({ exists: true, isDirectory: true });
  });

  test("refuses folders outside it, typed or through a link", async () => {
    for (const path of ["/", outside, join(root, ".."), join(root, "escape")]) {
      const { status, body } = await get(`/api/fs/list?path=${encodeURIComponent(path)}`, root);
      expect(status, path).toBe(403);
      expect(body.error).toBe("forbidden");
    }
    expect((await get(`/api/fs/resolve?path=${encodeURIComponent(outside)}`, root)).status).toBe(
      403,
    );
  });
});

describe("/api/fs without a root", () => {
  test("sees the whole machine, as on a developer's own computer", async () => {
    const { status } = await get(`/api/fs/list?path=${encodeURIComponent(outside)}`, null);
    expect(status).toBe(200);
  });
});
