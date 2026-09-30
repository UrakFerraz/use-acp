import { describe, expect, it } from "vitest";
import type { FactoryPhase } from "../../backend/src/contract.ts";
import { adwById, remainingPlanned } from "../software-factory-acp/adw-catalog.ts";
import {
  GHOST_MAX_PCT,
  layoutWaterfall,
  MIN_BAR_PCT,
  RIGHT_PAD_PCT,
  type WaterfallInput,
  ZONE_PCT,
} from "./factory-waterfall.js";

const T0 = Date.parse("2026-09-20T10:00:00.000Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

function phase(
  seq: number,
  name: string,
  from: number,
  to: number | null,
  extra: Partial<FactoryPhase> = {},
): FactoryPhase {
  return {
    phaseId: `run_${String(seq).padStart(2, "0")}_${name}`,
    adwId: "run",
    seq,
    name,
    kind:
      name === "request"
        ? "engineer"
        : name.startsWith("test") || name.startsWith("commit")
          ? "code"
          : "agent",
    owner: null,
    description: null,
    status: to === null ? "running" : "success",
    attempt: 0,
    retries: 0,
    error: null,
    startedAt: at(from),
    endedAt: to === null ? null : at(to),
    ...extra,
  };
}

const planned = adwById("plan_build_test")?.plannedPhases ?? [];

function input(phases: FactoryPhase[], overrides: Partial<WaterfallInput> = {}): WaterfallInput {
  const running = phases.some((p) => p.status === "running");
  const lastEnd = Math.max(T0, ...phases.map((p) => Date.parse(p.endedAt ?? p.startedAt ?? at(0))));
  return {
    run: {
      status: running ? "running" : "success",
      startedAt: at(0),
      endedAt: running ? null : new Date(lastEnd).toISOString(),
    },
    phases,
    planned,
    remaining: remainingPlanned,
    toolCalls: [],
    nowMs: T0 + 120_000,
    ...overrides,
  };
}

const finished = [
  phase(1, "request", 0, 1),
  phase(2, "plan", 1, 31),
  phase(3, "build", 31, 91),
  phase(4, "test_1", 91, 96),
  phase(5, "commit", 96, 96),
];

describe("layoutWaterfall", () => {
  it("draws one row per phase, in the order the run took them", () => {
    const shuffled = [
      finished[3],
      finished[0],
      finished[4],
      finished[1],
      finished[2],
    ] as FactoryPhase[];
    const { rows } = layoutWaterfall(input(shuffled));
    expect(rows.map((r) => r.name)).toEqual(["request", "plan", "build", "test_1", "commit"]);
    expect(rows.every((r) => !r.ghost)).toBe(true);
  });

  it("gives the engineer's request the fixed zone on the left", () => {
    const { rows, zonePct } = layoutWaterfall(input(finished));
    expect(zonePct).toBe(ZONE_PCT);
    expect(rows[0]).toMatchObject({
      leftPct: RIGHT_PAD_PCT,
      widthPct: ZONE_PCT - 2 * RIGHT_PAD_PCT,
    });
    expect(rows[1]?.leftPct).toBeCloseTo(ZONE_PCT);
  });

  it("cascades: no bar starts before the previous one ends, and all fit the track", () => {
    const { rows } = layoutWaterfall(input(finished));
    const bars = rows.slice(1);
    for (let i = 1; i < bars.length; i++) {
      const prev = bars[i - 1];
      expect(bars[i]?.leftPct).toBeGreaterThanOrEqual(
        (prev?.leftPct ?? 0) + (prev?.widthPct ?? 0) - 1e-9,
      );
    }
    const last = bars[bars.length - 1];
    expect((last?.leftPct ?? 0) + (last?.widthPct ?? 0)).toBeLessThanOrEqual(
      100 - RIGHT_PAD_PCT + 1e-9,
    );
  });

  it("gives a zero-length phase a readable width without overlapping its neighbours", () => {
    const { rows } = layoutWaterfall(input(finished));
    const commit = rows.find((r) => r.name === "commit");
    expect(commit?.widthPct).toBeGreaterThan(MIN_BAR_PCT * 0.8);
    expect(commit?.durationMs).toBe(0);
  });

  it("keeps proportion: the 60s build is twice the 30s plan", () => {
    const { rows } = layoutWaterfall(input(finished));
    const plan = rows.find((r) => r.name === "plan");
    const build = rows.find((r) => r.name === "build");
    expect((build?.widthPct ?? 0) / (plan?.widthPct ?? 1)).toBeCloseTo(2, 1);
  });

  it("a finished run's layout does not move with the clock", () => {
    const a = layoutWaterfall(input(finished, { nowMs: T0 + 200_000 }));
    const b = layoutWaterfall(input(finished, { nowMs: T0 + 9_000_000 }));
    expect(b).toEqual(a);
    expect(a.nowPct).toBeNull();
  });

  it("while running: the running bar grows with now, and the now line sits at its end", () => {
    const live = [phase(1, "request", 0, 1), phase(2, "plan", 1, 31), phase(3, "build", 31, null)];
    const early = layoutWaterfall(input(live, { nowMs: T0 + 40_000 }));
    const later = layoutWaterfall(input(live, { nowMs: T0 + 80_000 }));
    const build = (l: typeof early) => l.rows.find((r) => r.name === "build");
    expect(build(later)?.durationMs).toBe(49_000);
    expect(build(later)?.durationMs).toBeGreaterThan(build(early)?.durationMs ?? 0);
    const end = (build(later)?.leftPct ?? 0) + (build(later)?.widthPct ?? 0);
    expect(later.nowPct).toBeCloseTo(end, 5);
  });

  it("while running: the phases still to come are queued ghost rows at the right", () => {
    const live = [phase(1, "request", 0, 1), phase(2, "plan", 1, 31), phase(3, "build", 31, null)];
    const { rows, ghostStartPct } = layoutWaterfall(input(live));
    const ghosts = rows.filter((r) => r.ghost);
    expect(ghosts.map((g) => [g.name, g.status])).toEqual([
      ["test_1", "queued"],
      ["commit", "queued"],
    ]);
    expect(ghostStartPct).toBe(100 - RIGHT_PAD_PCT - 2 * 4);
    expect(ghosts[0]?.leftPct).toBe(ghostStartPct);
    expect(ghosts[1]?.leftPct ?? 0).toBeGreaterThan(ghosts[0]?.leftPct ?? 0);
  });

  it("a red suite makes its fix and the next test certain ghosts", () => {
    const live = [
      phase(1, "request", 0, 1),
      phase(2, "plan", 1, 31),
      phase(3, "build", 31, 91),
      phase(4, "test_1", 91, 96),
      phase(5, "fix_1", 96, null),
    ];
    const ghosts = layoutWaterfall(input(live))
      .rows.filter((r) => r.ghost)
      .map((r) => r.name);
    expect(ghosts).toEqual(["test_2", "commit"]);
  });

  it("caps the ghost zone however many phases are left", () => {
    const sdlc = adwById("simple_sdlc")?.plannedPhases ?? [];
    const { ghostStartPct } = layoutWaterfall(
      input([phase(1, "request", 0, null)], { planned: sdlc }),
    );
    expect(ghostStartPct).toBe(100 - RIGHT_PAD_PCT - GHOST_MAX_PCT);
  });

  it("finished runs draw no ghosts", () => {
    const failed = [phase(1, "request", 0, 1), phase(2, "plan", 1, 5, { status: "fail" })];
    const layout = layoutWaterfall(
      input(failed, { run: { status: "fail", startedAt: at(0), endedAt: at(5) } }),
    );
    expect(layout.rows.some((r) => r.ghost)).toBe(false);
  });

  it("labels the axis with clean offsets from the first agent phase, left to right", () => {
    const { axis, zonePct } = layoutWaterfall(input(finished));
    expect(axis[0]).toEqual({ pct: zonePct, label: "0s" });
    expect(axis.map((t) => t.label)).toEqual(expect.arrayContaining(["30s", "1m"]));
    for (let i = 1; i < axis.length; i++) {
      expect(axis[i]?.pct).toBeGreaterThan(axis[i - 1]?.pct ?? 0);
    }
  });

  it("the axis agrees with the bars: the 30s tick is where plan ends", () => {
    const { axis, rows } = layoutWaterfall(input(finished));
    const plan = rows.find((r) => r.name === "plan");
    const tick = axis.find((t) => t.label === "30s");
    expect(tick?.pct).toBeCloseTo((plan?.leftPct ?? 0) + (plan?.widthPct ?? 0), 5);
  });

  it("places tool calls within their bar", () => {
    const { rows } = layoutWaterfall(
      input(finished, {
        toolCalls: [
          { phaseId: "run_03_build", t: T0 + 61_000, ok: true },
          { phaseId: "run_03_build", t: T0 + 10_000, ok: false },
        ],
      }),
    );
    expect(rows.find((r) => r.name === "build")?.ticks).toEqual([
      { xPct: 50, ok: true },
      { xPct: 1, ok: false },
    ]);
  });

  it("an empty run lays out without NaN", () => {
    const layout = layoutWaterfall(
      input([], { run: { status: "running", startedAt: at(0), endedAt: null } }),
    );
    for (const row of layout.rows) {
      expect(Number.isFinite(row.leftPct) && Number.isFinite(row.widthPct)).toBe(true);
    }
    expect(layout.axis.every((t) => Number.isFinite(t.pct))).toBe(true);
  });

  it("a run without a request phase uses the whole track", () => {
    const { zonePct, rows } = layoutWaterfall(input(finished.slice(1)));
    expect(zonePct).toBe(0);
    expect(rows[0]?.leftPct).toBeCloseTo(0);
  });
});
