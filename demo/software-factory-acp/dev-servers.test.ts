// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { devServers, GENERATED_TYPES_DIR, reachable, waitFor } from "./dev-servers.ts";
import type { NodeGit } from "./git.ts";
import { initRepo } from "./test-support.ts";

let dir: string;
let git: NodeGit;
let server: Server | undefined;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "factory-dev-servers-"));
  git = await initRepo(dir);
  mkdirSync(join(dir, GENERATED_TYPES_DIR), { recursive: true });
  writeFileSync(join(dir, GENERATED_TYPES_DIR, "components.d.ts"), "export {};\n");
  await git.run(["add", "--", GENERATED_TYPES_DIR]);
  await git.run(["commit", "-q", "-m", "types"]);
});

afterEach(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function healthServer(): Promise<string> {
  server = createServer((_req, res) => {
    res.statusCode = 204;
    res.end();
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("reachable", () => {
  it("is true for any answer and false when nothing listens", async () => {
    expect(await reachable(await healthServer())).toBe(true);
    expect(await reachable("http://127.0.0.1:9/", 1000)).toBe(false);
  });
});

/** A server whose first `slowFirst` requests take `delayMs` to answer, like a cold dev server. */
async function compilingServer(slowFirst: number, delayMs: number): Promise<string> {
  let seen = 0;
  server = createServer((_req, res) => {
    const wait = seen++ < slowFirst ? delayMs : 0;
    setTimeout(() => {
      res.statusCode = 200;
      res.end("ok");
    }, wait);
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("waitFor", () => {
  const quick = { answerMs: 2000, startMs: 300, attemptMs: 200 };

  it("waits out a first request that takes longer than one attempt", async () => {
    const url = await compilingServer(2, 400);
    expect(await waitFor(url, quick)).toBe("answers");
  });

  it("is down when nothing listens, after the start grace only", async () => {
    const started = Date.now();
    expect(await waitFor("http://127.0.0.1:9/", quick)).toBe("down");
    expect(Date.now() - started).toBeLessThan(quick.answerMs);
  });

  it("is slow when something listens but never answers in time", async () => {
    const url = await compilingServer(100, 5000);
    expect(await waitFor(url, { ...quick, answerMs: 600 })).toBe("slow");
  });
});

describe("devServers.settle", () => {
  const fast = { quietMs: 150, pollMs: 25, timeoutMs: 5000 };

  it("waits until the generated types stop changing, then lists the dirty ones", async () => {
    const strapi = await healthServer();
    const site = devServers(dir, git, { ...fast, strapi });
    const file = join(dir, GENERATED_TYPES_DIR, "components.d.ts");
    // Strapi rewriting the types in a few bursts
    const writes = [0, 60, 120, 180].map(
      (ms) =>
        new Promise<void>((resolve) =>
          setTimeout(() => {
            writeFileSync(file, `export {}; // ${ms}\n`);
            resolve();
          }, ms),
        ),
    );
    const started = Date.now();
    const dirty = await site.settle();
    await Promise.all(writes);
    expect(dirty).toEqual([`${GENERATED_TYPES_DIR}/components.d.ts`]);
    // the last write was at 180ms: settled no sooner than a quiet period after it
    expect(Date.now() - started).toBeGreaterThanOrEqual(180 + fast.quietMs - 25);
  });

  it("settles with Strapi down once the files have been quiet for longer", async () => {
    const site = devServers(dir, git, { ...fast, strapi: "http://127.0.0.1:9" });
    expect(await site.settle()).toEqual([]);
  });

  it("strapiServes waits out a 403 until the content type answers 404 or 200", async () => {
    let seen = 0;
    server = createServer((req, res) => {
      // A new single type: forbidden until Strapi reloads and opens it, then "no entry yet"
      res.statusCode = req.url === "/api/campanha-verao" ? (seen++ < 3 ? 403 : 404) : 500;
      res.end();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const strapi = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const site = devServers(dir, git, { ...fast, strapi });
    expect(await site.strapiServes("/api/campanha-verao")).toBe(true);
    expect(seen).toBe(4);
  });

  it("strapiServes gives up when the path never stops being forbidden", async () => {
    server = createServer((_req, res) => {
      res.statusCode = 403;
      res.end();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const strapi = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const site = devServers(dir, git, { ...fast, timeoutMs: 300, strapi });
    expect(await site.strapiServes("api/x")).toBe(false);
  });

  it("strips trailing slashes from the base URLs", () => {
    const site = devServers(dir, git, { next: "http://a.test/", strapi: "http://b.test//" });
    expect([site.next, site.strapi]).toEqual(["http://a.test", "http://b.test"]);
  });
});
