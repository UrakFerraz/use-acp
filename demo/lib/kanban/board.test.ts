import { describe, expect, it } from "vitest";
import type { KanbanCard } from "../../../backend/src/kanban/contract.ts";
import {
  applyMove,
  cardAdw,
  dueLabel,
  foldersOf,
  groupByColumn,
  isFiltering,
  matchesFilters,
  NO_FILTERS,
  parseLabels,
  positionAt,
  runBadge,
} from "./board.js";

const ISO = "2026-11-28T12:00:00.000Z";

function card(overrides: Partial<KanbanCard> = {}): KanbanCard {
  return {
    id: "c1",
    title: "Add dark mode",
    description: "Toggle in the header",
    priority: "medium",
    due_date: null,
    labels: [],
    folder: "/repo/a",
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
    created_at: ISO,
    updated_at: ISO,
    ...overrides,
  };
}

describe("groupByColumn", () => {
  it("puts every column in, each sorted by position", () => {
    const groups = groupByColumn([
      card({ id: "b", position: 2 }),
      card({ id: "a", position: 1 }),
      card({ id: "r", column_id: "review" }),
    ]);
    expect(Object.keys(groups)).toEqual(["backlog", "in_progress", "review", "done"]);
    expect(groups.backlog.map((c) => c.id)).toEqual(["a", "b"]);
    expect(groups.in_progress).toEqual([]);
    expect(groups.review.map((c) => c.id)).toEqual(["r"]);
  });
});

describe("positionAt", () => {
  const column = [card({ id: "a", position: 1 }), card({ id: "b", position: 2 })];
  it("takes the midpoint between neighbours", () => {
    expect(positionAt(column, 1)).toBe(1.5);
  });
  it("goes before the first or after the last", () => {
    expect(positionAt(column, 0)).toBe(0);
    expect(positionAt(column, 2)).toBe(3);
  });
  it("starts an empty column at 1", () => {
    expect(positionAt([], 0)).toBe(1);
  });
});

describe("applyMove", () => {
  it("moves only the named card", () => {
    const moved = applyMove([card({ id: "a" }), card({ id: "b" })], "b", "in_progress", 5);
    expect(moved.map((c) => [c.id, c.column_id, c.position])).toEqual([
      ["a", "backlog", 1],
      ["b", "in_progress", 5],
    ]);
  });
});

describe("filters", () => {
  it("searches title, description and labels", () => {
    const c = card({ labels: ["frontend"] });
    expect(matchesFilters(c, { ...NO_FILTERS, search: "DARK" })).toBe(true);
    expect(matchesFilters(c, { ...NO_FILTERS, search: "header" })).toBe(true);
    expect(matchesFilters(c, { ...NO_FILTERS, search: "front" })).toBe(true);
    expect(matchesFilters(c, { ...NO_FILTERS, search: "stripe" })).toBe(false);
  });

  it("filters by priority, folder and run", () => {
    expect(matchesFilters(card({ priority: "high" }), { ...NO_FILTERS, priority: "low" })).toBe(
      false,
    );
    expect(matchesFilters(card(), { ...NO_FILTERS, folder: "/repo/b" })).toBe(false);
    expect(matchesFilters(card({ run_state: "running" }), { ...NO_FILTERS, run: "active" })).toBe(
      true,
    );
    expect(matchesFilters(card(), { ...NO_FILTERS, run: "active" })).toBe(false);
    expect(matchesFilters(card({ run_state: "failed" }), { ...NO_FILTERS, run: "attention" })).toBe(
      true,
    );
  });

  it("knows when nothing is filtered", () => {
    expect(isFiltering(NO_FILTERS)).toBe(false);
    expect(isFiltering({ ...NO_FILTERS, search: "  " })).toBe(false);
    expect(isFiltering({ ...NO_FILTERS, run: "active" })).toBe(true);
  });

  it("lists folders once, sorted", () => {
    expect(
      foldersOf([card({ folder: "/z" }), card({ folder: "/a" }), card({ folder: "/z" })]),
    ).toEqual(["/a", "/z"]);
  });
});

describe("runBadge", () => {
  it("says nothing for an idle card", () => {
    expect(runBadge(card(), [])).toBeNull();
  });

  it("tells waiting for the worker from waiting for the folder", () => {
    const pending = card({ id: "p", run_state: "pending" });
    expect(runBadge(pending, [pending])?.label).toBe("Waiting for worker");
    const holder = card({ id: "h", run_state: "running" });
    expect(runBadge(pending, [pending, holder])?.label).toBe("Queued: folder busy");
    const elsewhere = card({ id: "e", run_state: "running", folder: "/repo/b" });
    expect(runBadge(pending, [pending, elsewhere])?.label).toBe("Waiting for worker");
  });

  it("colours the outcome", () => {
    expect(runBadge(card({ run_state: "running" }), [])?.tone).toBe("busy");
    expect(runBadge(card({ run_state: "succeeded" }), [])?.tone).toBe("good");
    expect(runBadge(card({ run_state: "failed" }), [])?.tone).toBe("bad");
  });
});

describe("cardAdw", () => {
  it("prefers what the run chose over the override", () => {
    expect(cardAdw(card())).toBeNull();
    expect(cardAdw(card({ adw_override: "plan" }))).toEqual({ id: "plan", source: "override" });
    expect(cardAdw(card({ adw_override: "plan", chosen_adw: "plan" }))).toEqual({
      id: "plan",
      source: "chosen",
    });
  });
});

describe("dueLabel", () => {
  const today = new Date(2026, 10, 28);
  it("is overdue only before today and not once done", () => {
    expect(dueLabel(card({ due_date: "2026-11-27" }), today)?.overdue).toBe(true);
    expect(dueLabel(card({ due_date: "2026-11-28" }), today)?.overdue).toBe(false);
    expect(dueLabel(card({ due_date: "2026-11-27", column_id: "done" }), today)?.overdue).toBe(
      false,
    );
    expect(dueLabel(card(), today)).toBeNull();
  });
});

describe("parseLabels", () => {
  it("splits on commas, trims and drops duplicates", () => {
    expect(parseLabels(" ui, backend,,ui ")).toEqual(["ui", "backend"]);
  });
});
