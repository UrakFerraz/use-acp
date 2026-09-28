import { describe, expect, it, vi } from "vitest";
import type { RoleName } from "./adw-catalog.ts";
import { type MemberLike, MemberPool } from "./member-pool.ts";
import type { RoleSpec } from "./roster.ts";

function fakeRole(role: RoleName): RoleSpec {
  return {
    role,
    agentId: "claude",
    wsUrl: "ws://localhost:1/message",
    color: "#000",
    purpose: "test",
    writes: null,
    prompts: { system: "sys.md", user: "user.md" },
  };
}

function fakeMember(id: string): MemberLike {
  return {
    id,
    started: false,
    ask: vi.fn(async () => ({
      text: "{}",
      toolCalls: [],
      stopReason: "end_turn" as const,
      durationMs: 1,
    })),
    cancel: vi.fn(async () => {}),
    close: vi.fn(),
  };
}

describe("MemberPool", () => {
  it("creates a member lazily per role and reuses it across calls", () => {
    const made: string[] = [];
    const pool = new MemberPool(
      { planner: fakeRole("planner"), builder: fakeRole("builder") } as Record<RoleName, RoleSpec>,
      "/workspace",
      {
        factory: (role) => {
          made.push(role.role);
          return fakeMember(role.role);
        },
      },
    );

    const first = pool.get("planner");
    const second = pool.get("planner");
    expect(first).toBe(second);
    expect(made).toEqual(["planner"]);
    expect(pool.active()).toHaveLength(1);
  });

  it("throws a clear error for a role the roster doesn't have", () => {
    const pool = new MemberPool({} as Record<RoleName, RoleSpec>, "/workspace", {
      factory: () => fakeMember("x"),
    });
    expect(() => pool.get("builder")).toThrow(/no role "builder"/);
  });

  it("cancelAll cancels every created member, tolerating one that rejects", async () => {
    const ok = fakeMember("ok");
    const bad = fakeMember("bad");
    (bad.cancel as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("nope"));
    let calls = 0;
    const pool = new MemberPool(
      { planner: fakeRole("planner"), builder: fakeRole("builder") } as Record<RoleName, RoleSpec>,
      "/workspace",
      {
        factory: () => {
          calls++;
          return calls === 1 ? ok : bad;
        },
      },
    );
    pool.get("planner");
    pool.get("builder");
    await expect(pool.cancelAll()).resolves.toBeUndefined();
    expect(ok.cancel).toHaveBeenCalled();
    expect(bad.cancel).toHaveBeenCalled();
  });

  it("closeAll closes and forgets every member, so a later get() makes a fresh one", () => {
    let created = 0;
    const pool = new MemberPool(
      { planner: fakeRole("planner") } as Record<RoleName, RoleSpec>,
      "/workspace",
      {
        factory: () => {
          created++;
          return fakeMember(`m${created}`);
        },
      },
    );
    const first = pool.get("planner");
    pool.closeAll();
    expect(first.close).toHaveBeenCalled();
    expect(pool.active()).toHaveLength(0);

    const second = pool.get("planner");
    expect(second).not.toBe(first);
  });
});
