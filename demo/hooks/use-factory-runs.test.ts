import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { FactoryRunSummary } from "../../backend/src/contract.ts";
import type { FactoryClient } from "../lib/factory-api.js";
import { useFactoryRuns } from "./use-factory-runs.js";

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

function run(id: string, status: FactoryRunSummary["status"] = "success"): FactoryRunSummary {
  return {
    adwId: id,
    adwName: "adw_plan_build",
    request: null,
    engineer: null,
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
  };
}

function makeClient(overrides: Partial<FactoryClient> = {}) {
  return {
    runs: vi.fn(async () => ({ runs: [run("adw_1")] })),
    run: vi.fn(),
    events: vi.fn(),
    envelopes: vi.fn(),
    gates: vi.fn(),
    prompts: vi.fn(),
    archive: vi.fn(),
    ...overrides,
  } as FactoryClient & { [K in keyof FactoryClient]: ReturnType<typeof vi.fn> };
}

describe("useFactoryRuns", () => {
  test("loads runs", async () => {
    const client = makeClient();
    const { result, unmount } = renderHook(() => useFactoryRuns({ client }), {});
    expect(result.current.status).toBe("loading");
    await settle();

    expect(result.current.status).toBe("ok");
    expect(result.current.runs?.map((r) => r.adwId)).toEqual(["adw_1"]);
    await unmount();
  });

  test("goes offline, keeping the last runs, when the backend cannot be reached", async () => {
    const client = makeClient();
    const { result, unmount } = renderHook(() => useFactoryRuns({ client }), {});
    await settle();
    expect(result.current.runs).not.toBeNull();

    client.runs.mockRejectedValue(new TypeError("down"));
    await settle(15_000);
    expect(result.current.status).toBe("offline");
    expect(result.current.runs?.map((r) => r.adwId)).toEqual(["adw_1"]);
    await unmount();
  });

  test("polls fast while a run is running, slow otherwise", async () => {
    const client = makeClient({ runs: vi.fn(async () => ({ runs: [run("adw_1", "running")] })) });
    const { unmount } = renderHook(
      () => useFactoryRuns({ client, activePollMs: 3000, idlePollMs: 15_000 }),
      {},
    );
    await settle();
    expect(client.runs).toHaveBeenCalledTimes(1);

    await settle(3000);
    expect(client.runs).toHaveBeenCalledTimes(2);
    await settle(3000);
    expect(client.runs).toHaveBeenCalledTimes(3);

    client.runs.mockImplementation(async () => ({ runs: [run("adw_1", "success")] }));
    await settle(3000);
    expect(client.runs).toHaveBeenCalledTimes(4);

    // Now idle: the next poll should wait the slow interval, not the fast one
    await settle(3000);
    expect(client.runs).toHaveBeenCalledTimes(4);
    await settle(12_000);
    expect(client.runs).toHaveBeenCalledTimes(5);
    await unmount();
  });

  test("pauses while the page is hidden and resumes on visibility", async () => {
    const client = makeClient({ runs: vi.fn(async () => ({ runs: [run("adw_1", "running")] })) });
    const { unmount } = renderHook(() => useFactoryRuns({ client, activePollMs: 1000 }), {});
    await settle();
    expect(client.runs).toHaveBeenCalledTimes(1);

    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await settle(5000);
    expect(client.runs).toHaveBeenCalledTimes(1);

    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(client.runs).toHaveBeenCalledTimes(2);
    visibility.mockRestore();
    await unmount();
  });

  test("refresh() fetches again on demand", async () => {
    const client = makeClient();
    const { result, unmount } = renderHook(() => useFactoryRuns({ client }), {});
    await settle();
    act(() => result.current.refresh());
    await settle();
    expect(client.runs).toHaveBeenCalledTimes(2);
    await unmount();
  });
});
