import { describe, expect, test, vi } from "vitest";
import { createFactoryClient, FactoryApiError, getFactoryClient } from "./factory-api.js";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe("createFactoryClient", () => {
  test("sends run filters as a query string and leaves empty ones out", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({ runs: [] }));
    const client = createFactoryClient({ fetchImpl: fetchMock });
    await client.runs({ status: "running", acpSessionId: "", includeArchived: true });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/factory/runs?status=running&includeArchived=true",
    );
  });

  test("passes the abort signal through", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({ runs: [] }));
    const controller = new AbortController();
    await createFactoryClient({ fetchImpl: fetchMock }).runs({}, controller.signal);
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).signal).toBe(controller.signal);
  });

  test("reads a run's detail, events, envelopes and gates from their endpoints", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({}));
    const client = createFactoryClient({ fetchImpl: fetchMock });
    await client.run("adw_1");
    await client.events("adw_1", { after: 5, limit: 50, phaseId: "adw_1_00_plan" });
    await client.envelopes("adw_1", { phaseId: "adw_1_00_plan" });
    await client.gates("adw_1");

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "/api/factory/runs/adw_1",
      "/api/factory/runs/adw_1/events?after=5&limit=50&phaseId=adw_1_00_plan",
      "/api/factory/runs/adw_1/envelopes?phaseId=adw_1_00_plan",
      "/api/factory/runs/adw_1/gates",
    ]);
  });

  test("run() resolves to null on a 404, instead of throwing", async () => {
    const client = createFactoryClient({
      fetchImpl: vi.fn<typeof fetch>(async () => json({ error: "not_found" }, 404)),
    });
    await expect(client.run("missing")).resolves.toBeNull();
  });

  test("a non-2xx response other than 404 rejects with its status", async () => {
    const client = createFactoryClient({
      fetchImpl: vi.fn<typeof fetch>(async () => json({ error: "internal_error" }, 500)),
    });
    await expect(client.runs()).rejects.toMatchObject({ name: "FactoryApiError", status: 500 });
    await expect(client.runs()).rejects.toBeInstanceOf(FactoryApiError);
    await expect(client.run("adw_1")).rejects.toBeInstanceOf(FactoryApiError);
  });

  test("a network failure rejects with the fetch's own error", async () => {
    const client = createFactoryClient({
      fetchImpl: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch")),
    });
    await expect(client.runs()).rejects.toThrow("Failed to fetch");
  });

  test("archive() posts the desired state", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({ adwId: "adw_1", archived: true }));
    const client = createFactoryClient({ fetchImpl: fetchMock });
    const result = await client.archive("adw_1", true);

    expect(result).toEqual({ adwId: "adw_1", archived: true });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/factory/runs/adw_1/archive");
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ archived: true });
  });

  test("archive() rejects on a non-2xx response", async () => {
    const client = createFactoryClient({
      fetchImpl: vi.fn<typeof fetch>(async () => json({ error: "not_found" }, 404)),
    });
    await expect(client.archive("missing", true)).rejects.toBeInstanceOf(FactoryApiError);
  });
});

describe("getFactoryClient", () => {
  test("returns the same client on every call", () => {
    expect(getFactoryClient()).toBe(getFactoryClient());
  });
});
