import { describe, expect, test, vi } from "vitest";
import type { NewioConversation, NewioMessage } from "../../../backend/src/newio/contract.ts";
import { type NewioSource, NewioSync } from "./store.ts";

const ME = "me";

function conversation(id: string, overrides: Partial<NewioConversation> = {}): NewioConversation {
  return {
    id,
    kind: "dm",
    title: null,
    owner_id: ME,
    created_at: "2026-06-24T09:00:00.000Z",
    last_message_at: "2026-06-24T09:00:00.000Z",
    members: [],
    me: {
      role: "member",
      can_send: true,
      notify: "all",
      show_thoughts: false,
      show_tool_calls: false,
      pinned: false,
      muted: false,
      last_read_cursor: 0,
    },
    last_message: null,
    unread: 0,
    ...overrides,
  };
}

function message(id: string, cursor: number, overrides: Partial<NewioMessage> = {}): NewioMessage {
  return {
    id,
    cursor,
    conversation_id: "c1",
    sender_id: "them",
    kind: "text",
    body: id,
    mentions: [],
    attachments: [],
    visible_to: null,
    meta: {},
    created_at: "2026-06-24T09:01:00.000Z",
    edited_at: null,
    ...overrides,
  };
}

function setup(overrides: Partial<NewioSource> = {}) {
  const markRead = vi.fn().mockResolvedValue({});
  const source: NewioSource = {
    viewerId: ME,
    readOnly: false,
    conversations: vi.fn().mockResolvedValue([conversation("c1")]),
    conversation: vi.fn(async (id: string) => conversation(id, { title: "fetched" })),
    messages: vi.fn().mockResolvedValue({ messages: [message("m1", 1)], next_before: null }),
    contacts: vi.fn().mockResolvedValue([]),
    friendRequests: vi.fn().mockResolvedValue({ incoming: [], outgoing: [] }),
    streamUrl: () => "",
    attachmentUrl: () => "",
    markRead,
    ...overrides,
  };
  const sync = new NewioSync(source);
  sync.store.setState({ conversations: { c1: conversation("c1") } });
  return { sync, source, markRead };
}

describe("NewioSync", () => {
  test("a message for a closed conversation counts as unread and updates the preview", async () => {
    const { sync } = setup();
    await sync.apply({ type: "message.created", message: message("m2", 2) });
    const c1 = sync.store.getState().conversations.c1;
    expect(c1?.unread).toBe(1);
    expect(c1?.last_message?.id).toBe("m2");
  });

  test("the open conversation takes new messages into its thread and stays read", async () => {
    const { sync, markRead } = setup();
    await sync.open("c1");
    expect(sync.store.getState().threads.c1?.messages.map((m) => m.id)).toEqual(["m1"]);
    expect(markRead).toHaveBeenCalledWith("c1", 1);

    await sync.apply({ type: "message.created", message: message("m2", 2) });
    expect(sync.store.getState().threads.c1?.messages.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(sync.store.getState().conversations.c1?.unread).toBe(0);
    expect(markRead).toHaveBeenLastCalledWith("c1", 2);
  });

  test("private rows and your own messages never count as unread", async () => {
    const { sync } = setup();
    await sync.apply({
      type: "message.created",
      message: message("t1", 2, { kind: "thought", visible_to: ME }),
    });
    await sync.apply({ type: "message.created", message: message("mine", 3, { sender_id: ME }) });
    expect(sync.store.getState().conversations.c1?.unread).toBe(0);
  });

  test("a message in an unknown conversation fetches that conversation", async () => {
    const { sync, source } = setup();
    await sync.apply({
      type: "message.created",
      message: message("x", 5, { conversation_id: "c2" }),
    });
    expect(source.conversation).toHaveBeenCalledWith("c2");
    expect(sync.store.getState().conversations.c2?.title).toBe("fetched");
  });

  test("removal drops the conversation", async () => {
    const { sync } = setup();
    await sync.apply({ type: "conversation.removed", conversation_id: "c1" });
    expect(sync.store.getState().conversations.c1).toBeUndefined();
  });

  test("a pending message is replaced by its confirmed copy, or marked failed", async () => {
    const { sync } = setup();
    await sync.open("c1");
    const draft = message("mine", 0, { sender_id: ME });
    sync.addPending(draft);
    expect(sync.store.getState().threads.c1?.messages.at(-1)?.meta.pending).toBe(true);

    sync.confirm({ ...draft, cursor: 9 });
    await Promise.resolve();
    const messages = sync.store.getState().threads.c1?.messages ?? [];
    expect(messages.map((m) => [m.id, m.cursor])).toEqual([
      ["m1", 1],
      ["mine", 9],
    ]);

    sync.addPending(message("other", 0, { sender_id: ME }));
    sync.fail("c1", "other");
    expect(
      sync.store.getState().threads.c1?.messages.find((m) => m.id === "other")?.meta.failed,
    ).toBe(true);
  });

  test("a read-only source never marks anything read", async () => {
    const { sync, markRead } = setup({ readOnly: true });
    await sync.open("c1");
    await sync.apply({ type: "message.created", message: message("m2", 2) });
    expect(markRead).not.toHaveBeenCalled();
  });
});
