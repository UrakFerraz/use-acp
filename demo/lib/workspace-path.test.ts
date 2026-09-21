import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existingFolder, sessionFolder } from "./workspace-path.js";

let dir: string;
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "workspace-path-")));
  mkdirSync(join(dir, "project"));
  writeFileSync(join(dir, "a-file.txt"), "x");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("existingFolder", () => {
  it("accepts an existing directory and normalises it", () => {
    expect(existingFolder(join(dir, "project"))).toBe(join(dir, "project"));
    expect(existingFolder(`${dir}/project/../project/`)).toBe(join(dir, "project"));
  });

  it("refuses a relative path, with the spec's wording", () => {
    expect(() => existingFolder("src/app")).toThrow(/must be an absolute path.*src\/app/);
  });

  it("refuses a folder that does not exist, saying where it looked", () => {
    expect(() => existingFolder(join(dir, "missing"))).toThrow(/does not exist on the machine/);
  });

  it("refuses a file", () => {
    expect(() => existingFolder(join(dir, "a-file.txt"))).toThrow(/not a directory/);
  });
});

describe("sessionFolder", () => {
  it("uses the client's cwd even when a launch default exists", () => {
    expect(sessionFolder(join(dir, "project"), "/somewhere/else")).toBe(join(dir, "project"));
  });

  it("falls back to the launch default only when the client sent no cwd", () => {
    expect(sessionFolder(undefined, dir)).toBe(dir);
    expect(sessionFolder(null, dir)).toBe(dir);
    expect(sessionFolder("", dir)).toBe(dir);
  });

  it("falls back to the process directory when there is neither", () => {
    expect(sessionFolder(undefined, undefined)).toBe(resolve(process.cwd()));
  });

  it("does not fall back when the client's cwd is bad: that is an error, not a default", () => {
    expect(() => sessionFolder(join(dir, "missing"), dir)).toThrow(/does not exist/);
  });
});
