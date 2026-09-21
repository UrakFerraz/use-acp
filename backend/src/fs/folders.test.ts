import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { request } from "../test-utils.ts";
import {
  expandHome,
  HttpError,
  listFolders,
  MAX_LISTED_FOLDERS,
  resolveFolder,
  toAbsolute,
} from "./folders.ts";

let root: string; // a fake home
const isRoot = process.getuid?.() === 0;

beforeAll(async () => {
  // realpath, because tmpdir() may itself sit behind a symlink (macOS /var -> /private/var)
  root = await realpath(await mkdtemp(path.join(tmpdir(), "folders-")));
  for (const name of ["beta", "Alpha", "gamma", ".hidden", "with space"]) {
    await mkdir(path.join(root, name));
  }
  await mkdir(path.join(root, "Alpha", "nested"));
  await writeFile(path.join(root, "file.txt"), "not a folder");
  await symlink(path.join(root, "Alpha"), path.join(root, "link-to-alpha"));
  await symlink(path.join(root, "file.txt"), path.join(root, "link-to-file"));
  await symlink(path.join(root, "nowhere"), path.join(root, "dangling"));
  await mkdir(path.join(root, "locked"));
  await mkdir(path.join(root, "many"));
  await Promise.all(
    Array.from({ length: MAX_LISTED_FOLDERS + 5 }, (_, i) =>
      mkdir(path.join(root, "many", `d${String(i).padStart(4, "0")}`)),
    ),
  );
  if (!isRoot) await chmod(path.join(root, "locked"), 0o000);
});

afterAll(async () => {
  await chmod(path.join(root, "locked"), 0o755).catch(() => {});
  await rm(root, { recursive: true, force: true });
});

describe("expandHome / toAbsolute", () => {
  test("expands ~ and ~/", () => {
    expect(expandHome("~", "/home/u")).toBe("/home/u");
    expect(expandHome("~/dev/app", "/home/u")).toBe("/home/u/dev/app");
  });

  test("leaves ~user and paths that merely contain ~ alone", () => {
    expect(expandHome("~other/x", "/home/u")).toBe("~other/x");
    expect(expandHome("/tmp/~", "/home/u")).toBe("/tmp/~");
  });

  test("normalises dots and trailing slashes", () => {
    expect(toAbsolute("/a/b/../c/", "/h")).toBe("/a/c");
    expect(toAbsolute("  ~/x/./y  ", "/h")).toBe("/h/x/y");
  });

  test("a relative path is not a folder anyone can mean", () => {
    expect(toAbsolute("src/app", "/h")).toBeNull();
    expect(toAbsolute("../x", "/h")).toBeNull();
    expect(toAbsolute("~other", "/h")).toBeNull();
  });
});

describe("resolveFolder", () => {
  test("resolves ~ against the given home", async () => {
    expect(await resolveFolder("~", root)).toMatchObject({
      path: root,
      exists: true,
      isDirectory: true,
      readable: true,
    });
    expect((await resolveFolder("~/beta/", root)).path).toBe(path.join(root, "beta"));
  });

  test("resolves .. segments", async () => {
    expect((await resolveFolder(`${root}/beta/../gamma`, root)).path).toBe(
      path.join(root, "gamma"),
    );
  });

  test("returns the canonical path through a symlink", async () => {
    expect((await resolveFolder(path.join(root, "link-to-alpha"), root)).path).toBe(
      path.join(root, "Alpha"),
    );
  });

  test("a missing folder is reported, with the path normalised", async () => {
    expect(await resolveFolder(`${root}/nope/../missing`, root)).toEqual({
      path: path.join(root, "missing"),
      exists: false,
      isDirectory: false,
      readable: false,
    });
  });

  test("a file exists but is not a directory", async () => {
    expect(await resolveFolder(path.join(root, "file.txt"), root)).toMatchObject({
      exists: true,
      isDirectory: false,
    });
  });

  test("rejects a relative path", async () => {
    await expect(resolveFolder("some/dir", root)).rejects.toMatchObject({ status: 400 });
  });

  test.skipIf(isRoot)("a folder the user cannot enter is not readable", async () => {
    expect(await resolveFolder(path.join(root, "locked"), root)).toMatchObject({
      exists: true,
      isDirectory: true,
      readable: false,
    });
  });
});

describe("listFolders", () => {
  test("lists subfolders only, sorted without regard to case, hiding dotfolders", async () => {
    const listing = await listFolders(root, root);
    expect(listing.entries.map((e) => e.name)).toEqual([
      "Alpha",
      "beta",
      "gamma",
      "link-to-alpha",
      "locked",
      "many",
      "with space",
    ]);
    expect(listing.truncated).toBe(false);
  });

  test("never lists files, links to files, or dangling links", async () => {
    const names = (await listFolders(root, root)).entries.map((e) => e.name);
    expect(names).not.toContain("file.txt");
    expect(names).not.toContain("link-to-file");
    expect(names).not.toContain("dangling");
  });

  test("includes a symlink to a folder", async () => {
    const link = (await listFolders(root, root)).entries.find((e) => e.name === "link-to-alpha");
    expect(link?.path).toBe(path.join(root, "link-to-alpha"));
  });

  test("shows dotfolders on request", async () => {
    const names = (await listFolders(root, root, { hidden: true })).entries.map((e) => e.name);
    expect(names).toContain(".hidden");
  });

  test("entries carry the absolute path to use", async () => {
    const listing = await listFolders("~", root);
    expect(listing.entries.find((e) => e.name === "beta")?.path).toBe(path.join(root, "beta"));
  });

  test("gives the parent, and null at the filesystem root", async () => {
    expect((await listFolders(path.join(root, "Alpha"), root)).parent).toBe(root);
    expect((await listFolders("/", root)).parent).toBeNull();
  });

  test("caps a huge folder and says so", async () => {
    const listing = await listFolders(path.join(root, "many"), root);
    expect(listing.entries).toHaveLength(MAX_LISTED_FOLDERS);
    expect(listing.truncated).toBe(true);
    expect(listing.entries[0]?.name).toBe("d0000");
  });

  test("a missing folder is a 404, a file a 400", async () => {
    await expect(listFolders(`${root}/nope`, root)).rejects.toMatchObject({ status: 404 });
    await expect(listFolders(path.join(root, "file.txt"), root)).rejects.toMatchObject({
      status: 400,
    });
  });

  test.skipIf(isRoot)("an unreadable folder is a 403", async () => {
    await expect(listFolders(path.join(root, "locked"), root)).rejects.toBeInstanceOf(HttpError);
    await expect(listFolders(path.join(root, "locked"), root)).rejects.toMatchObject({
      status: 403,
    });
  });
});

describe("GET /api/fs/*", () => {
  const db = { query: async () => ({ rows: [], rowCount: 0 }) };
  const q = (p: string, extra = "") => `/api/fs/resolve?path=${encodeURIComponent(p)}${extra}`;

  test("resolve answers for a real folder, and includes the home directory", async () => {
    const { status, body } = await request(db, q(root));
    expect(status).toBe(200);
    expect(body).toMatchObject({ path: root, exists: true, isDirectory: true, readable: true });
    expect(typeof body.home).toBe("string");
  });

  test("resolve of a missing folder is a 200 saying it does not exist", async () => {
    const { status, body } = await request(db, q(`${root}/missing`));
    expect(status).toBe(200);
    expect(body.exists).toBe(false);
  });

  test.each([
    ["a relative path", "src/app"],
    ["~user", "~someone"],
    ["an empty path", ""],
  ])("resolve rejects %s with a 400 naming path", async (_name, value) => {
    const { status, body } = await request(db, q(value));
    expect(status).toBe(400);
    expect(JSON.stringify(body.issues)).toContain("path");
  });

  test("resolve without a path is a 400", async () => {
    expect((await request(db, "/api/fs/resolve")).status).toBe(400);
  });

  test("list returns subfolders, and hidden=1 adds dotfolders", async () => {
    const plain = await request(db, `/api/fs/list?path=${encodeURIComponent(root)}`);
    const names = (plain.body.entries as Array<{ name: string }>).map((e) => e.name);
    expect(names).toContain("beta");
    expect(names).not.toContain(".hidden");

    const hidden = await request(db, `/api/fs/list?path=${encodeURIComponent(root)}&hidden=1`);
    expect((hidden.body.entries as Array<{ name: string }>).map((e) => e.name)).toContain(
      ".hidden",
    );
  });

  test("list of a missing folder is a JSON 404, and of a file a 400", async () => {
    const missing = await request(db, `/api/fs/list?path=${encodeURIComponent(`${root}/nope`)}`);
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe("not_found");

    const file = await request(
      db,
      `/api/fs/list?path=${encodeURIComponent(path.join(root, "file.txt"))}`,
    );
    expect(file.status).toBe(400);
  });

  test.skipIf(isRoot)("list of an unreadable folder is a 403", async () => {
    const locked = await request(
      db,
      `/api/fs/list?path=${encodeURIComponent(path.join(root, "locked"))}`,
    );
    expect(locked.status).toBe(403);
    expect(locked.body.error).toBe("forbidden");
  });
});
