import { describe, expect, it } from "vitest";
import {
  addRecent,
  breadcrumbs,
  checkResolved,
  DEFAULT_FOLDER,
  displayFolder,
  folderFor,
  folderName,
  MAX_RECENT_FOLDERS,
  normalizeFolder,
  readRecent,
  readStoredFolder,
  readStoredFolders,
  resumeFolder,
  sameFolder,
  storeFolder,
  storeFolders,
  storeRecent,
  unverifiedFolder,
} from "./workspace-folder.js";

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

const throwingStore = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("quota");
  },
};

describe("normalizeFolder / sameFolder", () => {
  it("collapses repeated and trailing slashes, and keeps the root", () => {
    expect(normalizeFolder("/a//b///")).toBe("/a/b");
    expect(normalizeFolder("  /a/b/  ")).toBe("/a/b");
    expect(normalizeFolder("/")).toBe("/");
    expect(normalizeFolder("///")).toBe("/");
  });

  it("compares two spellings of one folder as equal, and empty as never equal", () => {
    expect(sameFolder("/a/b", "/a/b/")).toBe(true);
    expect(sameFolder("/a/b", "/a/c")).toBe(false);
    expect(sameFolder("/a", undefined)).toBe(false);
    expect(sameFolder(undefined, undefined)).toBe(false);
    expect(sameFolder("", "")).toBe(false);
  });
});

describe("folderName", () => {
  it("is the last segment", () => {
    expect(folderName("/home/u/dev/my-app")).toBe("my-app");
    expect(folderName("/home/u/dev/my-app/")).toBe("my-app");
    expect(folderName("/")).toBe("/");
  });
});

describe("displayFolder", () => {
  it("shows the home directory as ~", () => {
    expect(displayFolder("/home/u/dev/app", "/home/u")).toBe("~/dev/app");
    expect(displayFolder("/home/u", "/home/u")).toBe("~");
  });

  it("does not treat a sibling that merely starts with the home path as inside it", () => {
    expect(displayFolder("/home/user2/x", "/home/u")).toBe("/home/user2/x");
  });

  it("leaves a short path alone, and shortens a long one from the left", () => {
    expect(displayFolder("/tmp", null)).toBe("/tmp");
    const long = "/very/long/path/to/some/deeply/nested/project-name";
    const shown = displayFolder(long, null, 30);
    expect(shown.startsWith("…/")).toBe(true);
    expect(shown.length).toBeLessThanOrEqual(30);
    expect(shown.endsWith("project-name")).toBe(true);
  });

  it("keeps the final segment even when it alone is too long", () => {
    expect(displayFolder("/a/b/an-extremely-long-folder-name-indeed", null, 10)).toBe(
      "…/an-extremely-long-folder-name-indeed",
    );
  });
});

describe("breadcrumbs", () => {
  it("makes each level clickable, starting from the root", () => {
    expect(breadcrumbs("/home/u/app")).toEqual([
      { name: "/", path: "/" },
      { name: "home", path: "/home" },
      { name: "u", path: "/home/u" },
      { name: "app", path: "/home/u/app" },
    ]);
  });

  it("is just the root for the root", () => {
    expect(breadcrumbs("/")).toEqual([{ name: "/", path: "/" }]);
  });
});

describe("unverifiedFolder", () => {
  it("trusts an absolute path, normalised, and nothing else", () => {
    expect(unverifiedFolder("  /a/b/ ")).toBe("/a/b");
    expect(unverifiedFolder("~/dev")).toBeNull();
    expect(unverifiedFolder("src/app")).toBeNull();
    expect(unverifiedFolder("")).toBeNull();
  });
});

describe("checkResolved", () => {
  const base = { path: "/p", exists: true, isDirectory: true, readable: true };

  it("accepts a readable directory, returning its canonical path", () => {
    expect(checkResolved({ ...base, path: "/real/p" })).toEqual({ ok: true, path: "/real/p" });
  });

  it("explains each way a folder can be unusable", () => {
    expect(checkResolved({ ...base, exists: false, isDirectory: false, readable: false })).toEqual({
      ok: false,
      message: "This folder does not exist: /p",
    });
    expect(checkResolved({ ...base, isDirectory: false, readable: false })).toMatchObject({
      ok: false,
      message: expect.stringContaining("file, not a folder"),
    });
    expect(checkResolved({ ...base, readable: false })).toMatchObject({
      ok: false,
      message: expect.stringContaining("cannot be read"),
    });
  });
});

describe("addRecent", () => {
  it("puts the newest first", () => {
    expect(addRecent(["/a"], "/b")).toEqual(["/b", "/a"]);
  });

  it("moves a folder that is used again to the front instead of repeating it", () => {
    expect(addRecent(["/a", "/b", "/c"], "/c")).toEqual(["/c", "/a", "/b"]);
    expect(addRecent(["/a", "/b"], "/b/")).toEqual(["/b", "/a"]);
  });

  it("keeps only the newest few", () => {
    const many = ["/1", "/2", "/3", "/4", "/5"];
    const next = addRecent(many, "/6");
    expect(next).toHaveLength(MAX_RECENT_FOLDERS);
    expect(next[0]).toBe("/6");
    expect(next).not.toContain("/5");
  });

  it("does not mutate the list it was given", () => {
    const list = ["/a"];
    addRecent(list, "/b");
    expect(list).toEqual(["/a"]);
  });
});

describe("storage", () => {
  it("round-trips the folder and the recent list", () => {
    const store = memoryStore();
    storeFolder("/home/u/app", store);
    storeRecent(["/home/u/app", "/tmp"], store);
    expect(readStoredFolder(store)).toBe("/home/u/app");
    expect(readRecent(store)).toEqual(["/home/u/app", "/tmp"]);
  });

  it("defaults when nothing is stored", () => {
    expect(readStoredFolder(memoryStore())).toBe(DEFAULT_FOLDER);
    expect(readRecent(memoryStore())).toEqual([]);
  });

  it("ignores stored values that are not absolute paths", () => {
    expect(readStoredFolder(memoryStore({ "acp-demo:cwd": "relative/x" }))).toBe(DEFAULT_FOLDER);
    expect(
      readRecent(memoryStore({ "acp-demo:recent-cwds": JSON.stringify(["/ok", "no", 3, null]) })),
    ).toEqual(["/ok"]);
  });

  it("survives corrupt JSON and a non-array", () => {
    expect(readRecent(memoryStore({ "acp-demo:recent-cwds": "{oops" }))).toEqual([]);
    expect(readRecent(memoryStore({ "acp-demo:recent-cwds": '{"a":1}' }))).toEqual([]);
  });

  it("never throws when storage is blocked or full, or missing", () => {
    expect(readStoredFolder(throwingStore)).toBe(DEFAULT_FOLDER);
    expect(readRecent(throwingStore)).toEqual([]);
    expect(() => storeFolder("/x", throwingStore)).not.toThrow();
    expect(() => storeRecent(["/x"], throwingStore)).not.toThrow();
    expect(readStoredFolder(null)).toBe(DEFAULT_FOLDER);
    expect(() => storeFolder("/x", null)).not.toThrow();
  });
});

describe("a folder per agent", () => {
  it("round-trips the map", () => {
    const store = memoryStore();
    storeFolders({ claude: "/home/u/app", opencode: "/tmp" }, store);
    expect(readStoredFolders(store)).toEqual({ claude: "/home/u/app", opencode: "/tmp" });
  });

  it("drops entries that are not absolute paths, and survives bad JSON", () => {
    const key = "acp-demo:cwd-by-agent";
    expect(
      readStoredFolders(memoryStore({ [key]: JSON.stringify({ a: "/ok/", b: "rel", c: 3 }) })),
    ).toEqual({ a: "/ok" });
    expect(readStoredFolders(memoryStore({ [key]: "{oops" }))).toEqual({});
    expect(readStoredFolders(memoryStore({ [key]: "[]" }))).toEqual({});
    expect(readStoredFolders(memoryStore())).toEqual({});
  });

  it("never throws when storage is blocked or missing", () => {
    expect(readStoredFolders(throwingStore)).toEqual({});
    expect(() => storeFolders({ a: "/x" }, throwingStore)).not.toThrow();
    expect(() => storeFolders({ a: "/x" }, null)).not.toThrow();
  });

  it("folderFor falls back for an agent with no folder", () => {
    expect(folderFor({ a: "/x" }, "a", "/tmp")).toBe("/x");
    expect(folderFor({ a: "/x" }, "b", "/tmp")).toBe("/tmp");
  });

  describe("resumeFolder", () => {
    const folders = { claude: "/work/claude", opencode: "/work/opencode" };

    it("prefers the session's own folder", () => {
      expect(resumeFolder({ cwd: "/made/here", agentId: "claude" }, folders, "/tmp")).toBe(
        "/made/here",
      );
    });

    it("without one, uses the owning agent's folder, not another's", () => {
      expect(resumeFolder({ agentId: "claude" }, folders, "/tmp")).toBe("/work/claude");
      expect(resumeFolder({ agentId: "gemini" }, folders, "/tmp")).toBe("/tmp");
    });

    it("leaves the map unchanged", () => {
      const before = structuredClone(folders);
      resumeFolder({ agentId: "claude" }, folders, "/tmp");
      expect(folders).toEqual(before);
    });
  });
});
