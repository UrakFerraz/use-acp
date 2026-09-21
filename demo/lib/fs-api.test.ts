import { describe, expect, it, vi } from "vitest";
import { createFsClient, FsApiError } from "./fs-api.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("createFsClient", () => {
  it("resolves a path through the backend, encoding it", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({ path: "/a b", exists: true }));
    await createFsClient({ fetchImpl: fetchMock }).resolve("/a b/c&d");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/fs/resolve?path=%2Fa+b%2Fc%26d");
  });

  it("lists with hidden folders only when asked", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({ entries: [] }));
    const client = createFsClient({ fetchImpl: fetchMock });
    await client.list("/x");
    await client.list("/x", { hidden: true });
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "/api/fs/list?path=%2Fx",
      "/api/fs/list?path=%2Fx&hidden=1",
    ]);
  });

  it("passes the abort signal through", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({}));
    const controller = new AbortController();
    await createFsClient({ fetchImpl: fetchMock }).list("/x", {}, controller.signal);
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).signal).toBe(controller.signal);
  });

  it("rejects with the backend's message and status", async () => {
    const client = createFsClient({
      fetchImpl: vi.fn<typeof fetch>(async () =>
        json({ error: "not_found", message: "No such folder: /nope" }, 404),
      ),
    });
    await expect(client.list("/nope")).rejects.toMatchObject({
      name: "FsApiError",
      status: 404,
      message: "No such folder: /nope",
    });
  });

  it("uses the first validation issue when there is no message", async () => {
    const client = createFsClient({
      fetchImpl: vi.fn<typeof fetch>(async () =>
        json(
          {
            error: "invalid_request",
            issues: [{ path: "path", message: "Must be an absolute path" }],
          },
          400,
        ),
      ),
    });
    await expect(client.resolve("src")).rejects.toThrow("Must be an absolute path");
    await expect(client.resolve("src")).rejects.toBeInstanceOf(FsApiError);
  });

  it("copes with an error body that is not JSON", async () => {
    const client = createFsClient({
      fetchImpl: vi.fn<typeof fetch>(
        async () => new Response("<html>bad gateway</html>", { status: 502 }),
      ),
    });
    await expect(client.resolve("/x")).rejects.toMatchObject({
      status: 502,
      message: "Request failed (502)",
    });
  });

  it("a network failure is the fetch's own error, not an FsApiError", async () => {
    const client = createFsClient({
      fetchImpl: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch")),
    });
    const error = await client.resolve("/x").catch((e) => e);
    expect(error).toBeInstanceOf(TypeError);
    expect(error).not.toBeInstanceOf(FsApiError);
  });
});
