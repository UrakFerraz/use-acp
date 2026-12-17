import { describe, expect, test } from "vitest";
import type { KanbanCard } from "./contract.ts";
import {
  checkDelete,
  checkEdit,
  expireTransition,
  KanbanError,
  moveTransition,
  releaseTransition,
  retryTransition,
  revertTransition,
  workerTransition,
} from "./rules.ts";

const NOW = "2026-11-28T12:00:00.000Z";

function card(overrides: Partial<KanbanCard> = {}): KanbanCard {
  return {
    id: "c1",
    title: "Add dark mode",
    description: "",
    priority: "medium",
    due_date: null,
    labels: [],
    folder: "/repo",
    column_id: "backlog",
    position: 1,
    adw_override: null,
    config_id: "claude",
    run_state: "idle",
    chosen_adw: null,
    choice_reason: null,
    acp_session_id: null,
    adw_run_id: null,
    error: null,
    claimed_by: null,
    claimed_at: null,
    requested_at: null,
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
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof KanbanError) return error.code;
    throw error;
  }
  return null;
};

describe("moveTransition", () => {
  test("into In Progress requests a fresh run", () => {
    const { patch, activity } = moveTransition(
      card({ run_state: "failed", error: "boom", chosen_adw: "plan", adw_run_id: "r1" }),
      "in_progress",
      NOW,
    );
    expect(patch).toMatchObject({
      run_state: "pending",
      requested_at: NOW,
      error: null,
      chosen_adw: null,
      adw_run_id: null,
    });
    expect(activity.map(([kind]) => kind)).toEqual(["move", "run"]);
  });

  test("a rerun from Review starts over", () => {
    const { patch } = moveTransition(
      card({ column_id: "review", run_state: "succeeded" }),
      "in_progress",
      NOW,
    );
    expect(patch.run_state).toBe("pending");
  });

  test("back into In Progress while still cancelling is refused", () => {
    expect(
      code(() =>
        moveTransition(card({ column_id: "backlog", run_state: "cancelling" }), "in_progress", NOW),
      ),
    ).toBe("still_cancelling");
  });

  test("out of In Progress before the worker took it withdraws the request", () => {
    for (const run_state of ["pending", "queued"] as const) {
      const { patch } = moveTransition(
        card({ column_id: "in_progress", run_state }),
        "backlog",
        NOW,
      );
      expect(patch).toMatchObject({ run_state: "idle", requested_at: null, retry_at: null });
    }
  });

  test("out of In Progress while choosing or running asks to cancel", () => {
    for (const run_state of ["choosing", "running"] as const) {
      const { patch } = moveTransition(card({ column_id: "in_progress", run_state }), "done", NOW);
      expect(patch).toEqual({ run_state: "cancelling" });
    }
  });

  test("other moves leave the run alone", () => {
    expect(
      moveTransition(card({ column_id: "review", run_state: "succeeded" }), "done", NOW).patch,
    ).toEqual({});
    expect(
      moveTransition(card({ column_id: "in_progress", run_state: "failed" }), "backlog", NOW).patch,
    ).toEqual({});
  });

  test("a reorder within a column logs nothing", () => {
    expect(moveTransition(card(), "backlog", NOW)).toEqual({ patch: {}, activity: [] });
  });
});

describe("retryTransition", () => {
  test("puts a failed card back in In Progress", () => {
    const { patch } = retryTransition(card({ column_id: "backlog", run_state: "failed" }), NOW);
    expect(patch).toMatchObject({
      run_state: "pending",
      column_id: "in_progress",
      position: "end",
    });
  });

  test("keeps the column of a card already in In Progress", () => {
    const { patch } = retryTransition(
      card({ column_id: "in_progress", run_state: "cancelled" }),
      NOW,
    );
    expect(patch.column_id).toBeUndefined();
  });

  test("can set the ADW to run (Pick ADW), keeping it as the override", () => {
    const { patch, activity } = retryTransition(
      card({ column_id: "in_progress", run_state: "failed" }),
      NOW,
      "plan_build_test",
    );
    expect(patch).toMatchObject({ run_state: "pending", adw_override: "plan_build_test" });
    expect(activity.map(([, text]) => text)).toContain("ADW set to plan_build_test for the retry");
  });

  test("refuses anything not failed or cancelled", () => {
    expect(code(() => retryTransition(card({ run_state: "running" }), NOW))).toBe("not_retryable");
  });
});

describe("checkEdit and checkDelete", () => {
  test("the ADW override is Backlog-only", () => {
    expect(
      code(() => checkEdit(card({ column_id: "in_progress" }), { adw_override: "plan" })),
    ).toBe("override_backlog_only");
    expect(code(() => checkEdit(card(), { adw_override: "plan" }))).toBeNull();
    // resending the same value is not a change
    expect(
      code(() =>
        checkEdit(card({ column_id: "review", adw_override: "plan" }), { adw_override: "plan" }),
      ),
    ).toBeNull();
  });

  test("the folder is fixed while a run is active", () => {
    expect(code(() => checkEdit(card({ run_state: "queued" }), { folder: "/other" }))).toBe(
      "run_active",
    );
    expect(code(() => checkEdit(card({ run_state: "failed" }), { folder: "/other" }))).toBeNull();
  });

  test("a held card can't be deleted", () => {
    for (const run_state of ["choosing", "running", "cancelling"] as const) {
      expect(code(() => checkDelete(card({ run_state })))).toBe("run_active");
    }
    expect(code(() => checkDelete(card({ run_state: "pending" })))).toBeNull();
  });
});

describe("workerTransition", () => {
  const held = (overrides: Partial<KanbanCard> = {}) =>
    card({ column_id: "in_progress", run_state: "choosing", claimed_by: "w1", ...overrides });

  test("only the claiming worker may report", () => {
    expect(
      code(() => workerTransition(held(), { worker_id: "w2", run_state: "running" }, NOW)),
    ).toBe("not_claimed");
  });

  test("a card the worker no longer holds takes no reports", () => {
    expect(
      code(() =>
        workerTransition(
          held({ run_state: "failed" }),
          { worker_id: "w1", run_state: "running" },
          NOW,
        ),
      ),
    ).toBe("not_held");
  });

  test("running records the choice and start", () => {
    const { patch, activity } = workerTransition(
      held(),
      {
        worker_id: "w1",
        run_state: "running",
        chosen_adw: "plan_build_test",
        choice_reason: "code change with tests",
        acp_session_id: "s1",
        adw_run_id: "ab12cd34",
      },
      NOW,
    );
    expect(patch).toMatchObject({
      run_state: "running",
      chosen_adw: "plan_build_test",
      acp_session_id: "s1",
      adw_run_id: "ab12cd34",
      started_at: NOW,
    });
    expect(activity.map(([, text]) => text)).toEqual([
      "ADW plan_build_test: code change with tests",
      "factory run ab12cd34",
      "run started",
    ]);
  });

  test("names the factory run once, when it first reports it", () => {
    const running = held({ run_state: "running", adw_run_id: "ab12cd34" });
    expect(
      workerTransition(
        running,
        { worker_id: "w1", run_state: "running", adw_run_id: "ab12cd34" },
        NOW,
      ).activity,
    ).toEqual([]);
  });

  test("success moves the card to Review", () => {
    const { patch } = workerTransition(
      held({ run_state: "running" }),
      { worker_id: "w1", run_state: "succeeded" },
      NOW,
    );
    expect(patch).toMatchObject({
      run_state: "succeeded",
      finished_at: NOW,
      column_id: "review",
      position: "end",
    });
  });

  test("success after the card was moved away leaves it where it is", () => {
    const { patch } = workerTransition(
      held({ run_state: "cancelling", column_id: "backlog" }),
      { worker_id: "w1", run_state: "succeeded" },
      NOW,
    );
    expect(patch.run_state).toBe("succeeded");
    expect(patch.column_id).toBeUndefined();
  });

  test("queued releases the card until its retry time", () => {
    const { patch } = workerTransition(
      held(),
      { worker_id: "w1", run_state: "queued", retry_after_ms: 60_000 },
      NOW,
    );
    expect(patch).toMatchObject({
      run_state: "queued",
      claimed_by: null,
      retry_at: "2026-11-28T12:01:00.000Z",
    });
  });

  test("while cancelling, running stays cancelling and queued ends cancelled", () => {
    const cancelling = held({ run_state: "cancelling" });
    expect(
      workerTransition(cancelling, { worker_id: "w1", run_state: "running", adw_run_id: "r" }, NOW)
        .patch,
    ).toEqual({ adw_run_id: "r" });
    expect(
      workerTransition(cancelling, { worker_id: "w1", run_state: "queued" }, NOW).patch.run_state,
    ).toBe("cancelled");
  });

  test("failure keeps the card in In Progress with its error", () => {
    const { patch } = workerTransition(
      held({ run_state: "running" }),
      { worker_id: "w1", run_state: "failed", error: "tests red after 3 rounds" },
      NOW,
    );
    expect(patch).toMatchObject({ run_state: "failed", error: "tests red after 3 rounds" });
    expect(patch.column_id).toBeUndefined();
  });
});

describe("expireTransition", () => {
  const worker = { id: "w1", lastSeen: "2026-11-28T11:58:00.000Z" };
  const held = (run_state: KanbanCard["run_state"]) =>
    card({ column_id: "in_progress", run_state, claimed_by: "w1" });

  test("a running or choosing card of a silent worker fails, naming the worker", () => {
    for (const state of ["running", "choosing"] as const) {
      const t = expireTransition(held(state), worker, NOW);
      expect(t?.patch).toMatchObject({ run_state: "failed", finished_at: NOW });
      expect(t?.patch.error).toMatch(/w1 stopped reporting \(last seen 2026-11-28T11:58:00/);
      expect(t?.patch.claimed_by).toBeUndefined();
      expect(t?.activity[0]?.[0]).toBe("run");
    }
  });

  test("a cancelling card is cancelled", () => {
    expect(expireTransition(held("cancelling"), worker, NOW)?.patch).toEqual({
      run_state: "cancelled",
      finished_at: NOW,
    });
  });

  test("says when the worker was never seen", () => {
    const t = expireTransition(held("running"), { id: "w1", lastSeen: null }, NOW);
    expect(t?.patch.error).toMatch(/never seen since it claimed/);
  });

  test("leaves a card that is no longer that worker's", () => {
    expect(expireTransition(held("failed"), worker, NOW)).toBeNull();
    expect(expireTransition(held("pending"), worker, NOW)).toBeNull();
    expect(expireTransition({ ...held("running"), claimed_by: "w2" }, worker, NOW)).toBeNull();
  });
});

describe("launchpad release", () => {
  const SHA = "a".repeat(40);
  const FROM = "b".repeat(40);
  const BASE = "c".repeat(40);
  const reviewed = (overrides: Partial<KanbanCard> = {}) =>
    card({
      column_id: "review",
      run_state: "succeeded",
      chosen_adw: "lp_change",
      branch: "aos/card-c1",
      ...overrides,
    });
  const running = (overrides: Partial<KanbanCard> = {}) =>
    card({ column_id: "in_progress", run_state: "running", claimed_by: "w1", ...overrides });

  test("a run that pushed a branch records it, and the card waits in Review", () => {
    const { patch, activity } = workerTransition(
      running({ chosen_adw: "lp_change" }),
      { worker_id: "w1", run_state: "succeeded", branch: "aos/card-c1" },
      NOW,
    );
    expect(patch).toMatchObject({ branch: "aos/card-c1", column_id: "review", run_adw: null });
    expect(activity.map(([, text]) => text)).toContain("branch aos/card-c1 pushed, to approve");
  });

  test("Approve and publish queues lp_release for the card's branch", () => {
    const { patch, activity } = releaseTransition(reviewed(), NOW);
    expect(patch).toMatchObject({
      run_state: "pending",
      run_adw: "lp_release",
      column_id: "in_progress",
      requested_at: NOW,
    });
    expect(activity.at(-1)).toEqual(["release", "approved: publishing aos/card-c1"]);
  });

  test("only a card in Review, with a branch, not live and not running, can be published", () => {
    const code = (c: KanbanCard) => {
      try {
        releaseTransition(c, NOW);
        return "ok";
      } catch (error) {
        return (error as KanbanError).code;
      }
    };
    expect(code(reviewed({ branch: null }))).toBe("no_branch");
    expect(code(reviewed({ column_id: "done" }))).toBe("not_in_review");
    expect(code(reviewed({ run_state: "running" }))).toBe("run_active");
    expect(code(reviewed({ release_sha: SHA }))).toBe("already_live");
    expect(code(reviewed({ release_sha: SHA, reverted_at: NOW }))).toBe("ok");
  });

  test("a release records what went live and moves the card to Done", () => {
    const { patch, activity } = workerTransition(
      running({
        run_adw: "lp_release",
        branch: "aos/card-c1",
        reverted_at: "2026-11-01T00:00:00Z",
      }),
      {
        worker_id: "w1",
        run_state: "succeeded",
        released: { sha: SHA, from: FROM, base: BASE, url: "https://lp.example" },
      },
      NOW,
    );
    expect(patch).toMatchObject({
      release_sha: SHA,
      release_from: FROM,
      release_base: BASE,
      release_url: "https://lp.example",
      released_at: NOW,
      reverted_at: null,
      run_adw: null,
      column_id: "done",
    });
    expect(activity.map(([, text]) => text)).toContain(
      "in production: aaaaaaa at https://lp.example",
    );
  });

  test("a failed release keeps its ADW, so Retry publishes again", () => {
    const failed = card({
      ...running({ run_adw: "lp_release" }),
      ...workerTransition(
        running({ run_adw: "lp_release" }),
        { worker_id: "w1", run_state: "failed", error: "smoke failed -- rolled back" },
        NOW,
      ).patch,
    } as Partial<KanbanCard>);
    expect(failed.run_adw).toBe("lp_release");
    expect(retryTransition(failed, NOW).patch.run_adw).toBeUndefined();
    expect(retryTransition(failed, NOW, "lp_change").patch.run_adw).toBeNull();
  });

  test("Revert queues lp_revert for a live release, and back in Review it can be published again", () => {
    const live = card({
      column_id: "done",
      run_state: "succeeded",
      branch: "aos/card-c1",
      release_sha: SHA,
      release_from: FROM,
    });
    expect(revertTransition(live, NOW).patch).toMatchObject({
      run_adw: "lp_revert",
      run_state: "pending",
      column_id: "in_progress",
    });
    expect(() => revertTransition(card({ release_sha: SHA, reverted_at: NOW }), NOW)).toThrow(
      KanbanError,
    );
    expect(() => revertTransition(card(), NOW)).toThrow(KanbanError);

    const { patch } = workerTransition(
      running({ run_adw: "lp_revert", branch: "aos/card-c1", release_sha: SHA }),
      { worker_id: "w1", run_state: "succeeded", reverted: { from: SHA, to: FROM } },
      NOW,
    );
    expect(patch).toMatchObject({ reverted_at: NOW, column_id: "review", run_adw: null });
    const back = card({
      ...running({ branch: "aos/card-c1", release_sha: SHA }),
      ...patch,
    } as Partial<KanbanCard>);
    expect(releaseTransition(back, NOW).patch.run_adw).toBe("lp_release");
  });

  test("dragging a card into In Progress is a normal run, never a leftover release", () => {
    const { patch } = moveTransition(
      card({ column_id: "review", run_state: "failed", run_adw: "lp_release" }),
      "in_progress",
      NOW,
    );
    expect(patch.run_adw).toBeNull();
  });
});
