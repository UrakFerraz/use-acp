import { describe, expect, it } from "vitest";
import { DeployerError, deployerFromEnv, type Fetch, httpDeployer } from "./deployer-client.ts";

const TAG = "a".repeat(40);

/** A deployer whose job finishes on the second read */
function fakeFetch() {
  const seen: Array<{ method: string; url: string; auth: string; body?: string }> = [];
  let reads = 0;
  const fetchFn: Fetch = async (input, init) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seen.push({
      method: init?.method ?? "GET",
      url,
      auth: headers.authorization ?? "",
      body: init?.body as string,
    });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.endsWith("/deploy")) return json({ id: "job-1" }, 202);
    if (url.endsWith("/jobs/job-1")) {
      reads++;
      return json({
        id: "job-1",
        action: "deploy",
        state: reads < 2 ? "running" : "ok",
        log: reads < 2 ? ["pulling"] : ["pulling", "smoke passed"],
      });
    }
    if (url.endsWith("/status")) return new Response("unauthorized", { status: 401 });
    return json({ ready: true, next: true, strapi: true });
  };
  return { fetchFn, seen };
}

describe("httpDeployer", () => {
  it("starts a deploy and follows its log to the end, with the token", async () => {
    const { fetchFn, seen } = fakeFetch();
    const deployer = httpDeployer("http://d", "secret", { fetch: fetchFn, pollMs: 1 });
    const lines: string[] = [];
    const job = await deployer.deploy(TAG, (line) => lines.push(line));

    expect(job.state).toBe("ok");
    expect(lines).toEqual(["pulling", "smoke passed"]);
    expect(seen[0]).toMatchObject({
      method: "POST",
      url: "http://d/deploy",
      auth: "Bearer secret",
    });
    expect(JSON.parse(seen[0]?.body ?? "{}")).toEqual({ tag: TAG });
  });

  it("says what the deployer answered when it refuses", async () => {
    const { fetchFn } = fakeFetch();
    const deployer = httpDeployer("http://d", "wrong", { fetch: fetchFn });
    await expect(deployer.status()).rejects.toThrow(DeployerError);
    await expect(deployer.status()).rejects.toThrow("401");
  });

  it("is absent without DEPLOYER_TOKEN, and on aos-deployer by default", () => {
    expect(deployerFromEnv({})).toBeUndefined();
    expect(deployerFromEnv({ DEPLOYER_TOKEN: "t" })?.url).toBe("http://aos-deployer:8080");
  });
});
