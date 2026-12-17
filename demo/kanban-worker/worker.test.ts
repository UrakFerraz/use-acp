import { describe, expect, it } from "vitest";
import type { FactoryRunDetail } from "../../backend/src/contract.ts";
import type { KanbanAdwId, KanbanCard } from "../../backend/src/kanban/contract.ts";
import { type WorkerApi, WorkerApiError } from "./api.ts";
import { statusUrl } from "./cli.ts";
import type { FactoryRunner, FactoryStartHooks, FactoryTurnEnd } from "./factory-client.ts";
import { errorMessage } from "./factory-client.ts";
import { factoryRequest, isWorkspaceBusy } from "./request.ts";
import { KanbanWorker, outcomeReport, type Report, recoveryReport } from "./worker.ts";

const ISO = "2026-11-28T12:00:00.000Z";

function card(overrides: Partial<KanbanCard> = {}): KanbanCard {
  return {
    id: "c1",
    title: "Add dark mode",
    description: "A toggle in the header",
    priority: "medium",
    due_date: null,
    labels: [],
    folder: "/repo/a",
    column_id: "in_progress",
    position: 1,
    adw_override: "plan_build_test",
    config_id: "claude",
    run_state: "choosing",
    chosen_adw: null,
    choice_reason: null,
    acp_session_id: null,
    adw_run_id: null,
    error: null,
    claimed_by: "w1",
    claimed_at: ISO,
    requested_at: ISO,
    retry_at: null,
    started_at: null,
    finished_at: null,
    branch: null,
    run_adw: null,
    release_sha: null,
    release_from: null,
    release_base: null,
    release_url: null,
    released_at: null,
    reverted_at: null,
    created_at: ISO,
    updated_at: ISO,
    ...overrides,
  };
}

function runRecord(
  status: FactoryRunDetail["status"],
  error: string | null = null,
): FactoryRunDetail {
  return { adwId: "ab12cd34", status, error } as FactoryRunDetail;
}

/** An in-memory backend: a queue of cards to claim, cancels to hand out, and every report */
function fakeApi(
  options: {
    claimable?: KanbanCard[];
    held?: KanbanCard[];
    runs?: Record<string, FactoryRunDetail>;
  } = {},
) {
  const claimable = [...(options.claimable ?? [])];
  const reports: Array<[string, Report]> = [];
  let cancels: KanbanCard[] = [];
  const api: WorkerApi = {
    claim: async () => claimable.shift() ?? null,
    report: async (id, body) => {
      reports.push([id, body]);
      return card({ id });
    },
    held: async () => options.held ?? [],
    cancels: async () => {
      const out = cancels;
      cancels = [];
      return out;
    },
    factoryRun: async (id) => options.runs?.[id] ?? null,
  };
  return {
    api,
    reports,
    states: (id = "c1") => reports.filter(([cardId]) => cardId === id).map(([, r]) => r.run_state),
    cancel: (c: KanbanCard) => {
      cancels.push(c);
    },
  };
}

/** A factory whose runs the test finishes by hand */
function fakeRunner() {
  const runs = new Map<
    string,
    {
      adw: KanbanAdwId;
      hooks: FactoryStartHooks;
      finish: (end: FactoryTurnEnd) => void;
      cancelled: boolean;
      cwd: string;
    }
  >();
  const runner: FactoryRunner = {
    start(c, adw, hooks) {
      let finish!: (end: FactoryTurnEnd) => void;
      const done = new Promise<FactoryTurnEnd>((resolve) => {
        finish = resolve;
      });
      const entry = { adw, hooks, finish, cancelled: false, cwd: c.folder };
      runs.set(c.id, entry);
      return {
        done,
        cancel: async () => {
          entry.cancelled = true;
          finish({
            kind: "finished",
            stopReason: "cancelled",
            adwRunId: "ab12cd34",
            summary: "⏹ cancelled",
          });
        },
      };
    },
  };
  return { runner, runs };
}

const noSleep = async () => {};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("factoryRequest", () => {
  it("sends the ADW, the roster and the card", () => {
    expect(factoryRequest(card(), "plan_build_test")).toBe(
      "/plan_build_test --config claude Add dark mode\n\nA toggle in the header",
    );
  });
  it("keeps a title-only request from reading as a file path", () => {
    expect(factoryRequest(card({ title: "README.md", description: "" }), "document")).toBe(
      "/document --config claude Task: README.md",
    );
  });
  it("gives a launchpad ADW the card's branch, and lp_release and lp_revert what to act on", () => {
    const c = card({ id: "1f2e3d4c-5b6a-7980-aabb-ccddeeff0011" });
    expect(factoryRequest(c, "lp_change")).toBe(
      "/lp_change --config claude --branch aos/card-1f2e3d4c Add dark mode\n\nA toggle in the header",
    );
    expect(factoryRequest({ ...c, branch: "aos/card-old" }, "ds_component")).toContain(
      "--branch aos/card-old ",
    );
    expect(factoryRequest(c, "plan_build")).not.toContain("--branch");
    expect(factoryRequest({ ...c, branch: "aos/card-1f2e3d4c" }, "lp_release")).toBe(
      "/lp_release --config claude Release aos/card-1f2e3d4c\n\nAdd dark mode\n\nA toggle in the header",
    );
    expect(
      factoryRequest(
        { ...c, release_sha: "a".repeat(40), release_base: "b".repeat(40) },
        "lp_revert",
      ),
    ).toContain(`Revert ${"a".repeat(40)} back to ${"b".repeat(40)}\n\n`);
  });
  it("recognises the factory's busy folder", () => {
    expect(isWorkspaceBusy("Invalid request: workspace busy: run ab12 is active")).toBe(true);
    expect(isWorkspaceBusy("Config claude can't run Plan")).toBe(false);
  });
});

describe("errorMessage", () => {
  it("reads JSON-RPC error objects", () => {
    expect(errorMessage({ code: -32600, message: "Invalid request: workspace busy" })).toBe(
      "Invalid request: workspace busy",
    );
    expect(errorMessage(new Error("boom"))).toBe("boom");
  });
});

describe("statusUrl", () => {
  it("is the hub's /status next to its WebSocket", () => {
    expect(statusUrl("ws://localhost:3009/message")).toBe("http://localhost:3009/status");
  });
});

describe("outcomeReport", () => {
  const finished = (
    extra: Partial<Extract<FactoryTurnEnd, { kind: "finished" }>> = {},
  ): FactoryTurnEnd => ({
    kind: "finished",
    stopReason: "end_turn",
    adwRunId: "ab12cd34",
    summary: null,
    ...extra,
  });

  it("trusts the run record", () => {
    expect(outcomeReport(finished(), runRecord("success"))).toEqual({ run_state: "succeeded" });
    expect(outcomeReport(finished(), runRecord("fail", "tests red"))).toEqual({
      run_state: "failed",
      error: "tests red",
    });
    expect(outcomeReport(finished(), runRecord("cancelled"))).toEqual({ run_state: "cancelled" });
  });

  it("falls back to the closing line without a record", () => {
    expect(outcomeReport(finished({ summary: "✅ Plan · ab12" }), null).run_state).toBe(
      "succeeded",
    );
    expect(
      outcomeReport(finished({ summary: "❌ Plan · ab12 · failed at build: x" }), null),
    ).toEqual({
      run_state: "failed",
      error: "❌ Plan · ab12 · failed at build: x",
    });
  });

  it("queues a busy folder and fails any other refusal", () => {
    expect(
      outcomeReport(
        { kind: "error", message: "Invalid request: workspace busy", adwRunId: null },
        null,
      ).run_state,
    ).toBe("queued");
    expect(
      outcomeReport({ kind: "error", message: "cwd does not exist: /nope", adwRunId: null }, null),
    ).toEqual({ run_state: "failed", error: "cwd does not exist: /nope" });
  });
});

describe("recoveryReport", () => {
  it("re-queues a card whose run never started", () => {
    expect(recoveryReport(card({ run_state: "running" }), null)).toEqual({
      run_state: "queued",
      retry_after_ms: 0,
    });
  });
  it("reports a run that finished meanwhile", () => {
    expect(
      recoveryReport(card({ run_state: "running", adw_run_id: "ab12cd34" }), runRecord("success")),
    ).toEqual({
      run_state: "succeeded",
    });
  });
  it("fails a run the worker's stop cancelled, rather than calling it cancelled", () => {
    expect(
      recoveryReport(
        card({ run_state: "running", adw_run_id: "ab12cd34" }),
        runRecord("cancelled", "factory process closed"),
      ),
    ).toEqual({
      run_state: "failed",
      error: "the kanban worker stopped during the run (factory process closed) -- retry the card",
    });
  });

  it("fails a run the restart cut short, and cancels a card waiting to be cancelled", () => {
    expect(
      recoveryReport(card({ run_state: "running", adw_run_id: "ab12cd34" }), runRecord("running"))
        .run_state,
    ).toBe("failed");
    expect(
      recoveryReport(card({ run_state: "cancelling", adw_run_id: "x" }), runRecord("running")),
    ).toEqual({
      run_state: "cancelled",
    });
  });
});

describe("KanbanWorker", () => {
  it("runs a card with an ADW override and reports it succeeded", async () => {
    const backend = fakeApi({ claimable: [card()], runs: { ab12cd34: runRecord("success") } });
    const factory = fakeRunner();
    const worker = new KanbanWorker({ api: backend.api, runner: factory.runner, sleep: noSleep });

    await worker.tick();
    await flush();
    const run = factory.runs.get("c1");
    expect(run?.adw).toBe("plan_build_test");
    expect(run?.cwd).toBe("/repo/a");
    run?.hooks.onStarted({ acpSessionId: "s1", adwRunId: "ab12cd34" });
    run?.finish({ kind: "finished", stopReason: "end_turn", adwRunId: "ab12cd34", summary: "✅" });
    await worker.idle();

    expect(backend.reports.map(([, r]) => r)).toEqual([
      { run_state: "running", chosen_adw: "plan_build_test", choice_reason: "set on the card" },
      { run_state: "running", acp_session_id: "s1", adw_run_id: "ab12cd34" },
      { run_state: "succeeded" },
    ]);
  });

  it("runs the card's release without the chooser, and reports what went live", async () => {
    const released = {
      sha: "a".repeat(40),
      from: "b".repeat(40),
      base: "c".repeat(40),
      url: "https://lp.example",
    };
    const backend = fakeApi({
      claimable: [card({ adw_override: null, run_adw: "lp_release", branch: "aos/card-c1" })],
      runs: { ab12cd34: runRecord("success") },
    });
    const factory = fakeRunner();
    const worker = new KanbanWorker({ api: backend.api, runner: factory.runner, sleep: noSleep });

    await worker.tick();
    await flush();
    const run = factory.runs.get("c1");
    expect(run?.adw).toBe("lp_release");
    run?.hooks.onStarted({ acpSessionId: "s1", adwRunId: "ab12cd34" });
    run?.finish({
      kind: "finished",
      stopReason: "end_turn",
      adwRunId: "ab12cd34",
      summary: "✅",
      outputs: { released },
    });
    await worker.idle();

    expect(backend.reports.map(([, r]) => r)).toEqual([
      { run_state: "running", chosen_adw: "lp_release", choice_reason: "approved on the card" },
      { run_state: "running", acp_session_id: "s1", adw_run_id: "ab12cd34" },
      { run_state: "succeeded", released },
    ]);
  });

  it("fails a card with no ADW when there is no chooser, without starting anything", async () => {
    const backend = fakeApi({ claimable: [card({ adw_override: null })] });
    const factory = fakeRunner();
    const worker = new KanbanWorker({ api: backend.api, runner: factory.runner, sleep: noSleep });
    await worker.tick();
    await worker.idle();
    expect(factory.runs.size).toBe(0);
    expect(backend.states()).toEqual(["failed"]);
  });

  it("asks the chooser for a card with no ADW, and runs its pick with the reason", async () => {
    const backend = fakeApi({ claimable: [card({ adw_override: null })] });
    const factory = fakeRunner();
    const asked: string[] = [];
    const worker = new KanbanWorker({
      api: backend.api,
      runner: factory.runner,
      sleep: noSleep,
      chooser: {
        choose: async (c) => {
          asked.push(c.id);
          return { adw: "build_test", reason: "small change", confidence: "high" };
        },
      },
    });
    await worker.tick();
    await flush();
    expect(asked).toEqual(["c1"]);
    expect(factory.runs.get("c1")?.adw).toBe("build_test");
    expect(backend.reports[0]?.[1]).toEqual({
      run_state: "running",
      chosen_adw: "build_test",
      choice_reason: "small change (high confidence)",
    });
  });

  it("never asks the chooser about a card with an override", async () => {
    const backend = fakeApi({ claimable: [card({ adw_override: "scout" })] });
    const factory = fakeRunner();
    let asked = 0;
    const worker = new KanbanWorker({
      api: backend.api,
      runner: factory.runner,
      sleep: noSleep,
      chooser: {
        choose: async () => {
          asked++;
          return { adw: "plan", reason: "x", confidence: "low" };
        },
      },
    });
    await worker.tick();
    await flush();
    expect(asked).toBe(0);
    expect(factory.runs.get("c1")?.adw).toBe("scout");
  });

  it("fails the card, with the chooser's error and no run, when the chooser can't pick", async () => {
    const backend = fakeApi({ claimable: [card({ adw_override: null })] });
    const factory = fakeRunner();
    const worker = new KanbanWorker({
      api: backend.api,
      runner: factory.runner,
      sleep: noSleep,
      chooser: {
        choose: async () => {
          throw new Error("can't reach the ADW chooser at ws://localhost:3003/message");
        },
      },
    });
    await worker.tick();
    await worker.idle();
    expect(factory.runs.size).toBe(0);
    expect(backend.reports).toEqual([
      [
        "c1",
        {
          run_state: "failed",
          error:
            "Couldn't choose an ADW: can't reach the ADW chooser at ws://localhost:3003/message. Pick one on the card and retry.",
        },
      ],
    ]);
  });

  it("cancels without a run when the card leaves In Progress while its ADW is chosen", async () => {
    const c = card({ adw_override: null });
    const backend = fakeApi({ claimable: [c] });
    const factory = fakeRunner();
    let pick!: () => void;
    const worker = new KanbanWorker({
      api: backend.api,
      runner: factory.runner,
      sleep: noSleep,
      chooser: {
        choose: () =>
          new Promise((resolve) => {
            pick = () => resolve({ adw: "plan", reason: "spec", confidence: "high" });
          }),
      },
    });
    await worker.tick();
    backend.cancel({ ...c, run_state: "cancelling" });
    await worker.tick();
    pick();
    await worker.idle();
    expect(factory.runs.size).toBe(0);
    expect(backend.states()).toEqual(["cancelled"]);
  });

  it("reports the run's failure from its record", async () => {
    const backend = fakeApi({
      claimable: [card()],
      runs: { ab12cd34: runRecord("fail", "tests red after 3 rounds") },
    });
    const factory = fakeRunner();
    const worker = new KanbanWorker({ api: backend.api, runner: factory.runner, sleep: noSleep });
    await worker.tick();
    await flush();
    factory.runs
      .get("c1")
      ?.finish({ kind: "finished", stopReason: "end_turn", adwRunId: "ab12cd34", summary: null });
    await worker.idle();
    expect(backend.reports.at(-1)?.[1]).toEqual({
      run_state: "failed",
      error: "tests red after 3 rounds",
    });
  });

  it("cancels a running card the board asked to cancel", async () => {
    const c = card();
    const backend = fakeApi({ claimable: [c], runs: { ab12cd34: runRecord("cancelled") } });
    const factory = fakeRunner();
    const worker = new KanbanWorker({ api: backend.api, runner: factory.runner, sleep: noSleep });
    await worker.tick();
    backend.cancel({ ...c, run_state: "cancelling" });
    await worker.tick();
    await worker.idle();
    expect(factory.runs.get("c1")?.cancelled).toBe(true);
    expect(backend.states().at(-1)).toBe("cancelled");
  });

  it("reports a cancel for a card nothing here runs", async () => {
    const backend = fakeApi();
    const worker = new KanbanWorker({
      api: backend.api,
      runner: fakeRunner().runner,
      sleep: noSleep,
    });
    backend.cancel(card({ id: "orphan", run_state: "cancelling" }));
    await worker.tick();
    expect(backend.reports).toEqual([["orphan", { run_state: "cancelled" }]]);
  });

  it("puts a card back in the queue when the factory says the folder is busy", async () => {
    const backend = fakeApi({ claimable: [card()] });
    const factory = fakeRunner();
    const worker = new KanbanWorker({
      api: backend.api,
      runner: factory.runner,
      sleep: noSleep,
      busyRetryMs: 5_000,
    });
    await worker.tick();
    await flush();
    factory.runs.get("c1")?.finish({
      kind: "error",
      message: "Invalid request: workspace busy: run 9f is active",
      adwRunId: null,
    });
    await worker.idle();
    expect(backend.reports.at(-1)?.[1]).toMatchObject({
      run_state: "queued",
      retry_after_ms: 5_000,
    });
  });

  it("runs at most maxParallel cards and claims nothing while the factory is down", async () => {
    const backend = fakeApi({
      claimable: [
        card({ id: "a", folder: "/a" }),
        card({ id: "b", folder: "/b" }),
        card({ id: "c", folder: "/c" }),
      ],
    });
    const factory = fakeRunner();
    let up = false;
    const worker = new KanbanWorker({
      api: backend.api,
      runner: factory.runner,
      maxParallel: 2,
      factoryReachable: async () => up,
      sleep: noSleep,
    });
    await worker.tick();
    expect(factory.runs.size).toBe(0);
    up = true;
    await worker.tick();
    await flush();
    expect([...factory.runs.keys()]).toEqual(["a", "b"]);

    factory.runs
      .get("a")
      ?.finish({ kind: "finished", stopReason: "end_turn", adwRunId: null, summary: "✅" });
    await flush();
    await flush();
    await worker.tick();
    await flush();
    expect([...factory.runs.keys()]).toEqual(["a", "b", "c"]);
  });

  it("settles cards an earlier run of the worker held", async () => {
    const backend = fakeApi({
      held: [
        card({ id: "never-started", run_state: "running" }),
        card({ id: "finished", run_state: "running", adw_run_id: "done1" }),
      ],
      runs: { done1: { ...runRecord("success"), adwId: "done1" } },
    });
    const worker = new KanbanWorker({
      api: backend.api,
      runner: fakeRunner().runner,
      sleep: noSleep,
    });
    await worker.recover();
    expect(backend.reports).toEqual([
      ["never-started", { run_state: "queued", retry_after_ms: 0 }],
      ["finished", { run_state: "succeeded" }],
    ]);
  });

  it("retries a report the backend couldn't take, but not one it refused", async () => {
    const backend = fakeApi();
    let failures = 2;
    const sent: string[] = [];
    backend.api.report = async (id, body) => {
      if (failures-- > 0) throw new TypeError("fetch failed");
      sent.push(body.run_state);
      return card({ id });
    };
    const worker = new KanbanWorker({
      api: backend.api,
      runner: fakeRunner().runner,
      sleep: noSleep,
    });
    backend.cancel(card({ id: "x", run_state: "cancelling" }));
    await worker.tick();
    expect(sent).toEqual(["cancelled"]);

    let calls = 0;
    backend.api.report = async () => {
      calls++;
      throw new WorkerApiError(409, "not_held", "A failed card takes no worker reports");
    };
    backend.cancel(card({ id: "y", run_state: "cancelling" }));
    await worker.tick();
    expect(calls).toBe(1);
  });

  it("only ever hands the factory the card's own folder", async () => {
    const cards = [card({ id: "x", folder: "/work/x" }), card({ id: "y", folder: "/work/y" })];
    const backend = fakeApi({ claimable: cards });
    const factory = fakeRunner();
    const worker = new KanbanWorker({ api: backend.api, runner: factory.runner, sleep: noSleep });
    await worker.tick();
    await flush();
    expect([...factory.runs.values()].map((run) => run.cwd)).toEqual(["/work/x", "/work/y"]);
  });
});
