import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type {
  FactoryEnvelopesResponse,
  FactoryEventsPage,
  FactoryGatesResponse,
  FactoryRunDetail,
} from "../../backend/src/contract.ts";
import type { FactoryClient } from "../lib/factory-api.js";
import { useFactoryRun } from "./use-factory-run.js";

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function renderHook<P, R>(hook: (props: P) => R, initialProps: P) {
  const result: { current: R } = {} as { current: R };
  const container = document.createElement("div");
  const root = createRoot(container);
  function Probe({ props }: { props: P }) {
    result.current = hook(props);
    return null;
  }
  act(() => {
    root.render(createElement(Probe, { props: initialProps }));
  });
  return {
    result,
    rerender: async (props: P) => {
      await act(async () => {
        root.render(createElement(Probe, { props }));
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function detail(status: FactoryRunDetail["status"] = "running"): FactoryRunDetail {
  return {
    adwId: "adw_1",
    adwName: "adw_plan_build",
    request: "add a /health endpoint",
    engineer: "dan",
    configId: "claude",
    status,
    acpSessionId: null,
    workspace: null,
    error: null,
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: null,
    totalTokens: 0,
    totalCost: 0,
    rev: 0,
    archived: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
    phases: [],
    agents: [],
    usage: { read: 0, written: 0 },
  };
}

function page(
  events: FactoryEventsPage["events"],
  nextCursor: number | null,
  hasMore = false,
): FactoryEventsPage {
  return { events, nextCursor, hasMore };
}

function makeClient(overrides: Partial<FactoryClient> = {}) {
  return {
    runs: vi.fn(),
    run: vi.fn(async () => detail()),
    events: vi.fn(async (): Promise<FactoryEventsPage> => page([], null)),
    envelopes: vi.fn(async (): Promise<FactoryEnvelopesResponse> => ({ envelopes: [] })),
    gates: vi.fn(async (): Promise<FactoryGatesResponse> => ({ gates: [] })),
    prompts: vi.fn(),
    archive: vi.fn(),
    ...overrides,
  } as FactoryClient & { [K in keyof FactoryClient]: ReturnType<typeof vi.fn> };
}

describe("useFactoryRun", () => {
  test("does nothing without an adwId", async () => {
    const client = makeClient();
    const { result, unmount } = renderHook(() => useFactoryRun(null, { client }), {});
    await settle();
    expect(result.current.status).toBe("loading");
    expect(result.current.detail).toBeNull();
    expect(client.run).not.toHaveBeenCalled();
    await unmount();
  });

  test("loads the detail, events, envelopes and gates", async () => {
    const client = makeClient({
      events: vi.fn(async () => page([{ eventId: "e1", cursor: 1, type: "log" } as never], 1)),
    });
    const { result, unmount } = renderHook((id: string) => useFactoryRun(id, { client }), "adw_1");
    expect(result.current.status).toBe("loading");
    await settle();

    expect(result.current.status).toBe("ok");
    expect(result.current.detail?.adwId).toBe("adw_1");
    expect(result.current.events.map((e) => e.eventId)).toEqual(["e1"]);
    await unmount();
  });

  test("follows the cursor across pages until hasMore is false", async () => {
    const client = makeClient({
      events: vi
        .fn()
        .mockResolvedValueOnce(page([{ eventId: "e1", cursor: 1, type: "log" } as never], 1, true))
        .mockResolvedValueOnce(
          page([{ eventId: "e2", cursor: 2, type: "log" } as never], 2, false),
        ),
    });
    const { result, unmount } = renderHook((id: string) => useFactoryRun(id, { client }), "adw_1");
    await settle();

    expect(client.events).toHaveBeenCalledTimes(2);
    expect(result.current.events.map((e) => e.eventId)).toEqual(["e1", "e2"]);
    await unmount();
  });

  test("only fetches events newer than what it already has, on each subsequent poll", async () => {
    const client = makeClient({
      events: vi
        .fn()
        .mockResolvedValueOnce(page([{ eventId: "e1", cursor: 3, type: "log" } as never], 3, false))
        .mockResolvedValueOnce(page([], 3, false)),
    });
    const { unmount } = renderHook(
      (id: string) => useFactoryRun(id, { client, pollMs: 1000 }),
      "adw_1",
    );
    await settle();
    expect(client.events.mock.calls[0]?.[1]).toEqual({ after: undefined, limit: 500 });

    await settle(1000);
    expect(client.events.mock.calls[1]?.[1]).toEqual({ after: 3, limit: 500 });
    await unmount();
  });

  test("polls while running and stops once it leaves running", async () => {
    const client = makeClient({
      run: vi.fn().mockResolvedValueOnce(detail("running")).mockResolvedValue(detail("success")),
    });
    const { result, unmount } = renderHook(
      (id: string) => useFactoryRun(id, { client, pollMs: 1000 }),
      "adw_1",
    );
    await settle();
    expect(client.run).toHaveBeenCalledTimes(1);

    await settle(1000);
    expect(client.run).toHaveBeenCalledTimes(2);
    expect(result.current.detail?.status).toBe("success");

    // Left "running": no more polling
    await settle(5000);
    expect(client.run).toHaveBeenCalledTimes(2);
    await unmount();
  });

  test("never fetches at all for a run that is already finished", async () => {
    const client = makeClient({ run: vi.fn(async () => detail("success")) });
    const { unmount } = renderHook(
      (id: string) => useFactoryRun(id, { client, pollMs: 1000 }),
      "adw_1",
    );
    await settle();
    expect(client.run).toHaveBeenCalledTimes(1);

    await settle(5000);
    expect(client.run).toHaveBeenCalledTimes(1);
    await unmount();
  });

  test("switching to a new adwId starts clean, with its own cursor", async () => {
    const client = makeClient();
    client.run.mockImplementation(async (id: string) => ({ ...detail(), adwId: id }));
    const { result, rerender, unmount } = renderHook(
      (id: string) => useFactoryRun(id, { client }),
      "adw_1" as string,
    );
    await settle();
    expect(result.current.detail?.adwId).toBe("adw_1");

    await rerender("adw_2");
    await settle();
    expect(result.current.detail?.adwId).toBe("adw_2");
    expect(client.events.mock.calls.at(-1)?.[1]).toEqual({ after: undefined, limit: 500 });
    await unmount();
  });

  test("goes offline when the backend cannot be reached", async () => {
    const client = makeClient({ run: vi.fn().mockRejectedValue(new TypeError("down")) });
    const { result, unmount } = renderHook((id: string) => useFactoryRun(id, { client }), "adw_1");
    await settle();
    expect(result.current.status).toBe("offline");
    await unmount();
  });

  test("resolves to a null detail when the backend has no such run", async () => {
    const client = makeClient({ run: vi.fn(async () => null) });
    const { result, unmount } = renderHook((id: string) => useFactoryRun(id, { client }), "adw_1");
    await settle();
    expect(result.current.status).toBe("ok");
    expect(result.current.detail).toBeNull();
    await unmount();
  });

  test("refresh() fetches again on demand", async () => {
    const client = makeClient();
    const { result, unmount } = renderHook((id: string) => useFactoryRun(id, { client }), "adw_1");
    await settle();
    act(() => result.current.refresh());
    await settle();
    expect(client.run).toHaveBeenCalledTimes(2);
    await unmount();
  });

  test("refetches envelopes and gates only when an event says they changed", async () => {
    const client = makeClient({
      events: vi
        .fn()
        .mockResolvedValueOnce(page([], null))
        .mockResolvedValueOnce(page([{ eventId: "t", cursor: 1, type: "tool_call" } as never], 1))
        .mockResolvedValueOnce(page([{ eventId: "g", cursor: 2, type: "gate_fail" } as never], 2))
        .mockResolvedValue(page([], 2)),
    });
    const { unmount } = renderHook(
      (id: string) => useFactoryRun(id, { client, pollMs: 1000 }),
      "adw_1",
    );
    await settle();
    expect(client.gates).toHaveBeenCalledTimes(1); // first load
    await settle(1000); // a tool call: nothing to refetch
    expect(client.gates).toHaveBeenCalledTimes(1);
    await settle(1000); // a gate verdict: refetch
    expect(client.gates).toHaveBeenCalledTimes(2);
    expect(client.envelopes).toHaveBeenCalledTimes(2);
    await unmount();
  });

  test("pauses while the page is hidden", async () => {
    const client = makeClient();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { unmount } = renderHook(
      (id: string) => useFactoryRun(id, { client, pollMs: 1000 }),
      "adw_1",
    );
    await settle();
    await settle(5000);
    expect(client.run).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();
    expect(client.run).toHaveBeenCalledTimes(2);
    visibility.mockRestore();
    await unmount();
  });
});
