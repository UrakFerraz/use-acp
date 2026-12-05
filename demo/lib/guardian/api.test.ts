import { describe, expect, test, vi } from "vitest";
import { createGuardianClient, GuardianApiError } from "./api.ts";

function fakeFetch(status: number, body: unknown) {
  return vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status }),
  );
}

describe("the guardian client", () => {
  test("sends a kill to the backend as JSON, and returns the pids being ended", async () => {
    const fetchImpl = fakeFetch(200, { ok: true, pids: [51, 50] });
    const client = createGuardianClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await client.kill(3003, 50, 123)).toEqual([51, 50]);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("/api/guardian/kill");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ port: 3003, pid: 50, startTicks: 123 });
  });

  test("a hub's refusal comes back in words", async () => {
    const gone = createGuardianClient({
      fetchImpl: fakeFetch(410, { ok: false, reason: "gone" }) as unknown as typeof fetch,
    });
    await expect(gone.kill(3003, 50, 1)).rejects.toThrow("That process has already ended");
    const noTurn = createGuardianClient({
      fetchImpl: fakeFetch(409, { ok: false, reason: "no-turn" }) as unknown as typeof fetch,
    });
    await expect(noTurn.interrupt(3003, "#1")).rejects.toMatchObject({
      status: 409,
      message: "That agent isn't running a turn",
    });
  });

  test("the backend's own refusals keep their message or name the field", async () => {
    const unreachable = createGuardianClient({
      fetchImpl: fakeFetch(502, {
        error: "hub_unreachable",
        message: "Hub 3003: not running",
      }) as unknown as typeof fetch,
    });
    await expect(unreachable.interrupt(3003, "#1")).rejects.toThrow("Hub 3003: not running");
    const invalid = createGuardianClient({
      fetchImpl: fakeFetch(400, {
        error: "invalid_request",
        issues: [{ path: "minAgeMs", message: "Too small" }],
      }) as unknown as typeof fetch,
    });
    const error = await invalid.updateSettings({ minAgeMs: -1 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GuardianApiError);
    expect((error as Error).message).toBe("minAgeMs: Too small");
  });
});
