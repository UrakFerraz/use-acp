import { describe, expect, test } from "vitest";
import type { NewioMessage } from "../../../backend/src/newio/contract.ts";
import { isStale, sectionConversations } from "./conversation.ts";
import { mergeMessages, threadItems } from "./grouping.ts";

let cursor = 0;
function message(
  sender: string,
  minute: number,
  overrides: Partial<NewioMessage> = {},
): NewioMessage {
  cursor += 1;
  return {
    id: `m${cursor}`,
    cursor,
    conversation_id: "c",
    sender_id: sender,
    kind: "text",
    body: `${sender} ${minute}`,
    mentions: [],
    attachments: [],
    visible_to: null,
    meta: {},
    created_at: new Date(2026, 5, 24, 9, minute).toISOString(),
    edited_at: null,
    ...overrides,
  };
}

describe("threadItems", () => {
  test("groups a sender's consecutive messages under one header", () => {
    const items = threadItems([message("a", 0), message("a", 1), message("b", 2), message("a", 3)]);
    expect(items.map((item) => item.type)).toEqual(["day", "group", "group", "group"]);
    const first = items[1];
    expect(first?.type === "group" && first.messages).toHaveLength(2);
  });

  test("a long pause starts a new header", () => {
    const items = threadItems([message("a", 0), message("a", 30)]);
    expect(items.filter((item) => item.type === "group")).toHaveLength(2);
  });

  test("system lines stand alone and break the run", () => {
    const items = threadItems([
      message("a", 0),
      message("a", 1, { kind: "system", body: "added @leo" }),
      message("a", 2),
    ]);
    expect(items.map((item) => item.type)).toEqual(["day", "group", "system", "group"]);
  });

  test("a new day gets a separator", () => {
    const tomorrow = message("a", 0, { created_at: new Date(2026, 5, 25, 9, 0).toISOString() });
    const items = threadItems([message("a", 0), tomorrow]);
    expect(items.map((item) => item.type)).toEqual(["day", "group", "day", "group"]);
  });
});

describe("mergeMessages", () => {
  test("dedupes by id and keeps cursor order", () => {
    const a = message("a", 0);
    const b = message("b", 1);
    const c = message("c", 2);
    expect(mergeMessages([a, c], [b, { ...a, body: "edited" }]).map((m) => [m.id, m.body])).toEqual(
      [
        [a.id, "edited"],
        [b.id, b.body],
        [c.id, c.body],
      ],
    );
  });
});

describe("conversation helpers", () => {
  const base = {
    id: "c",
    title: "#544",
    owner_id: "o",
    created_at: "",
    members: [],
    me: {
      role: "member" as const,
      can_send: true,
      notify: "all" as const,
      show_thoughts: false,
      show_tool_calls: false,
      pinned: false,
      muted: false,
      last_read_cursor: 0,
    },
    last_message: null,
    unread: 0,
  };
  const now = Date.parse("2026-10-03T00:00:00.000Z");

  test("only a Work Session quiet for 14 days is stale", () => {
    const old = "2026-09-01T00:00:00.000Z";
    const recent = "2026-09-30T00:00:00.000Z";
    expect(isStale({ ...base, kind: "work_session", last_message_at: old }, now)).toBe(true);
    expect(isStale({ ...base, kind: "work_session", last_message_at: recent }, now)).toBe(false);
    expect(isStale({ ...base, kind: "group", last_message_at: old }, now)).toBe(false);
  });

  test("sections put pinned first and search by title or member", () => {
    const conversations = [
      {
        ...base,
        id: "a",
        kind: "group" as const,
        title: "Mobile Dev",
        last_message_at: "2026-10-01T00:00:00.000Z",
      },
      {
        ...base,
        id: "b",
        kind: "work_session" as const,
        last_message_at: "2026-10-02T00:00:00.000Z",
      },
      {
        ...base,
        id: "c",
        kind: "group" as const,
        title: "Team onboarding",
        last_message_at: "2026-10-02T12:00:00.000Z",
        me: { ...base.me, pinned: true },
      },
    ];
    const all = sectionConversations(conversations, "me");
    expect(all.pinned.map((c) => c.id)).toEqual(["c"]);
    expect(all.groups.map((c) => c.id)).toEqual(["a"]);
    expect(all.workSessions.map((c) => c.id)).toEqual(["b"]);
    expect(sectionConversations(conversations, "me", "mobile").groups.map((c) => c.id)).toEqual([
      "a",
    ]);
    expect(sectionConversations(conversations, "me", "mobile").pinned).toEqual([]);
  });
});
