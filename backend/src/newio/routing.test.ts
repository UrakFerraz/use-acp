import { describe, expect, test } from "vitest";
import { nextRun, parseSchedule } from "./cron.ts";
import {
  type DeliveryCheck,
  NEWIO_TOOLS,
  ownsConversation,
  pinnedConversation,
  routeKey,
  sessionKind,
  shareTarget,
  shouldDeliver,
  toolsFor,
} from "./routing.ts";

const dm = { id: "d1", kind: "dm" as const };
const group = { id: "g1", kind: "group" as const };
const ws = { id: "w1", kind: "work_session" as const };
// A group pointed at a folder of its own
const project = { id: "g2", kind: "group" as const, working_dir: "/srv/app" };

describe("routeKey", () => {
  test("shared: one session for everything", () => {
    expect(routeKey("shared", { kind: "message", conversation: ws })).toBe("shared");
    expect(routeKey("shared", { kind: "contact" })).toBe("shared");
    expect(routeKey("shared", { kind: "cron", cronId: "c" })).toBe("shared");
  });

  test("isolated: one per conversation, plus contacts and each cron", () => {
    expect(routeKey("isolated", { kind: "message", conversation: dm })).toBe("conv:d1");
    expect(routeKey("isolated", { kind: "message", conversation: ws })).toBe("conv:w1");
    expect(routeKey("isolated", { kind: "contact" })).toBe("contacts");
    expect(routeKey("isolated", { kind: "cron", cronId: "c" })).toBe("cron:c");
  });

  test("chat-shared: a hub for DMs, groups and contacts; spokes for Work Sessions and crons", () => {
    expect(routeKey("chat-shared", { kind: "message", conversation: dm })).toBe("hub");
    expect(routeKey("chat-shared", { kind: "message", conversation: group })).toBe("hub");
    expect(routeKey("chat-shared", { kind: "contact" })).toBe("hub");
    expect(routeKey("chat-shared", { kind: "message", conversation: ws })).toBe("ws:w1");
    expect(routeKey("chat-shared", { kind: "cron", cronId: "c" })).toBe("cron:c");
  });

  test("chat-shared: a group with a working directory gets a spoke of its own", () => {
    expect(routeKey("chat-shared", { kind: "message", conversation: project })).toBe("grp:g2");
    // Unset (or empty) leaves it in the hub; a folder on a Work Session keeps its spoke
    const unset = { ...project, working_dir: null };
    expect(routeKey("chat-shared", { kind: "message", conversation: unset })).toBe("hub");
    const wsWithDir = { ...ws, working_dir: "/srv/app" };
    expect(routeKey("chat-shared", { kind: "message", conversation: wsWithDir })).toBe("ws:w1");
    // The other modes don't change: isolated was per conversation already, shared has one
    expect(routeKey("isolated", { kind: "message", conversation: project })).toBe("conv:g2");
    expect(routeKey("shared", { kind: "message", conversation: project })).toBe("shared");
  });

  test("kinds and pinned conversations", () => {
    expect(["shared", "hub", "ws:x", "conv:x", "contacts", "cron:x"].map(sessionKind)).toEqual([
      "shared",
      "hub",
      "spoke",
      "conversation",
      "contacts",
      "cron",
    ]);
    expect(pinnedConversation("ws:w1")).toBe("w1");
    expect(sessionKind("grp:g2")).toBe("spoke");
    expect(pinnedConversation("grp:g2")).toBe("g2");
    expect(pinnedConversation("conv:d1")).toBe("d1");
    expect(pinnedConversation("hub")).toBeNull();
  });
});

describe("ownsConversation", () => {
  test("shared owns everything", () => {
    expect(ownsConversation("shared", "shared", ws)).toBe(true);
  });

  test("isolated owns only its own conversation", () => {
    expect(ownsConversation("isolated", "conv:d1", dm)).toBe(true);
    expect(ownsConversation("isolated", "conv:d1", group)).toBe(false);
    expect(ownsConversation("isolated", "contacts", dm)).toBe(false);
  });

  test("chat-shared: the hub owns DMs and groups, a spoke its Work Session", () => {
    expect(ownsConversation("chat-shared", "hub", dm)).toBe(true);
    expect(ownsConversation("chat-shared", "hub", group)).toBe(true);
    expect(ownsConversation("chat-shared", "hub", ws)).toBe(false);
    expect(ownsConversation("chat-shared", "ws:w1", ws)).toBe(true);
    expect(ownsConversation("chat-shared", "ws:w1", dm)).toBe(false);
    expect(ownsConversation("chat-shared", "cron:c", dm)).toBe(false);
  });

  test("chat-shared: a group with a working directory is its spoke's, not the hub's", () => {
    expect(ownsConversation("chat-shared", "grp:g2", project)).toBe(true);
    expect(ownsConversation("chat-shared", "hub", project)).toBe(false);
    expect(ownsConversation("chat-shared", "grp:g2", group)).toBe(false);
  });
});

describe("shareTarget", () => {
  test("shared has nothing to share with", () => {
    expect(shareTarget("shared", "shared", ws)).toHaveProperty("error");
  });

  test("isolated is point-to-point", () => {
    expect(shareTarget("isolated", "conv:d1", group)).toEqual({ routeKey: "conv:g1" });
    expect(shareTarget("isolated", "cron:c", dm)).toEqual({ routeKey: "conv:d1" });
    expect(shareTarget("isolated", "conv:d1", null)).toHaveProperty("error");
    expect(shareTarget("isolated", "conv:d1", dm)).toHaveProperty("error");
  });

  test("chat-shared is hub-and-spoke", () => {
    expect(shareTarget("chat-shared", "hub", ws)).toEqual({ routeKey: "ws:w1" });
    expect(shareTarget("chat-shared", "hub", group)).toHaveProperty("error");
    // Spokes always hand back to the hub, never to another spoke
    expect(shareTarget("chat-shared", "ws:w1", { id: "w2", kind: "work_session" })).toEqual({
      routeKey: "hub",
    });
    expect(shareTarget("chat-shared", "cron:c", null)).toEqual({ routeKey: "hub" });
  });

  test("chat-shared: the hub briefs a group's own spoke, which hands back to the hub", () => {
    expect(shareTarget("chat-shared", "hub", project)).toEqual({ routeKey: "grp:g2" });
    expect(shareTarget("chat-shared", "grp:g2", null)).toEqual({ routeKey: "hub" });
  });
});

describe("toolsFor", () => {
  const has = (tools: string[], tool: string) => tools.includes(tool);

  test("shared gets everything but share_context", () => {
    const tools = toolsFor("shared", "shared");
    expect(has(tools, "send_message")).toBe(true);
    expect(has(tools, "share_context")).toBe(false);
    expect(has(tools, "create_work_session")).toBe(true);
    expect(tools).toHaveLength(NEWIO_TOOLS.length - 1);
  });

  test("chat-shared spokes can't create conversations; cron sessions can't send", () => {
    const spoke = toolsFor("chat-shared", "ws:w1");
    expect(has(spoke, "send_message")).toBe(true);
    expect(has(spoke, "share_context")).toBe(true);
    expect(has(spoke, "create_dm")).toBe(false);
    const cron = toolsFor("chat-shared", "cron:c");
    expect(has(cron, "send_message")).toBe(false);
    expect(has(cron, "create_group")).toBe(false);
    // A group's own spoke is a spoke like any other
    expect(toolsFor("chat-shared", "grp:g2")).toEqual(spoke);
    const hub = toolsFor("chat-shared", "hub");
    expect(has(hub, "create_work_session")).toBe(true);
    expect(has(hub, "send_message")).toBe(true);
  });

  test("isolated: conversations send, contacts and cron sessions hand off", () => {
    expect(has(toolsFor("isolated", "conv:d1"), "send_message")).toBe(true);
    expect(has(toolsFor("isolated", "contacts"), "send_message")).toBe(false);
    expect(has(toolsFor("isolated", "cron:c"), "send_message")).toBe(false);
    expect(has(toolsFor("isolated", "cron:c"), "create_dm")).toBe(true);
    expect(has(toolsFor("isolated", "conv:d1"), "share_context")).toBe(true);
  });

  test("everyone reads memory, crons and messages", () => {
    for (const key of ["shared", "hub", "ws:w", "conv:c", "contacts", "cron:c"]) {
      const tools = toolsFor(key === "shared" ? "shared" : "chat-shared", key);
      expect(has(tools, "list_messages")).toBe(true);
      expect(has(tools, "get_memory")).toBe(true);
      expect(has(tools, "schedule_cron")).toBe(true);
    }
  });
});

describe("shouldDeliver", () => {
  const owner = { id: "nan", kind: "human" as const, owner_id: null };
  const base: DeliveryCheck = {
    agent: {
      id: "alex",
      kind: "agent",
      owner_id: "nan",
      username: "agent_alex",
      dm_allowlist: "owner_and_agents",
    },
    conversationKind: "group",
    notify: "mentions",
    sender: owner,
    mentions: [],
    areContacts: true,
  };

  test("never the agent's own messages", () => {
    expect(shouldDeliver({ ...base, notify: "all", sender: { ...base.agent } })).toBe(false);
  });

  test("notify levels in groups and Work Sessions", () => {
    expect(shouldDeliver({ ...base, notify: "all" })).toBe(true);
    expect(shouldDeliver({ ...base, notify: "none", mentions: ["agent_alex"] })).toBe(false);
    expect(shouldDeliver(base)).toBe(false);
    expect(shouldDeliver({ ...base, mentions: ["agent_alex"] })).toBe(true);
    expect(shouldDeliver({ ...base, mentions: ["everyone"] })).toBe(true);
  });

  test("DMs follow the allowlist", () => {
    const stranger = { id: "dan", kind: "human" as const, owner_id: null };
    const dmCheck = { ...base, conversationKind: "dm" as const, notify: "all" as const };
    expect(shouldDeliver(dmCheck)).toBe(true);
    expect(shouldDeliver({ ...dmCheck, sender: stranger })).toBe(false);
    expect(
      shouldDeliver({
        ...dmCheck,
        sender: stranger,
        agent: { ...base.agent, dm_allowlist: "contacts" },
      }),
    ).toBe(true);
  });
});

describe("cron schedules", () => {
  const now = new Date("2026-10-02T07:00:00.000Z");

  test("every N seconds, minutes or hours", () => {
    expect(parseSchedule("every 30m")).toEqual({ kind: "every", ms: 30 * 60_000 });
    expect(parseSchedule("every 2h")).toEqual({ kind: "every", ms: 2 * 3_600_000 });
    expect(parseSchedule("Every 90 s")).toEqual({ kind: "every", ms: 90_000 });
    expect(parseSchedule("every 10s")).toHaveProperty("error");
  });

  test("a one-shot at an ISO time", () => {
    expect(parseSchedule("at 2026-10-03T07:00:00Z")).toEqual({
      kind: "at",
      at: new Date("2026-10-03T07:00:00Z"),
    });
    expect(parseSchedule("at tomorrow")).toHaveProperty("error");
    expect(parseSchedule("daily")).toHaveProperty("error");
  });

  test("nextRun", () => {
    expect(nextRun({ kind: "every", ms: 60_000 }, now)).toEqual(
      new Date("2026-10-02T07:01:00.000Z"),
    );
    const at = new Date("2026-10-02T08:00:00.000Z");
    expect(nextRun({ kind: "at", at }, now)).toEqual(at);
    expect(nextRun({ kind: "at", at: now }, now)).toBeNull();
  });
});
