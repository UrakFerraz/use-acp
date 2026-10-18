import { describe, expect, test } from "vitest";
import type {
  NewioAccount,
  NewioConversation,
  NewioMessage,
} from "../../backend/src/newio/contract.ts";
import { contactEvent, contextEvent, cronEvent, messageEvent, preamble } from "./prompt.ts";

const agent: NewioAccount = {
  id: "a1",
  kind: "agent",
  username: "agent_alex",
  display_name: "Alex Claude (Coder)",
  bio: "",
  role: "",
  avatar_url: null,
  owner_id: "o1",
  created_at: "2026-06-22T00:00:00.000Z",
  public_profile: true,
  require_friend_approval: false,
  dm_allowlist: "owner_and_agents",
  memory_enabled: true,
};
const owner = {
  ...agent,
  id: "o1",
  kind: "human" as const,
  username: "nan",
  display_name: "Nan Qin",
  owner_id: null,
};

const conversation: NewioConversation = {
  id: "c1",
  kind: "work_session",
  title: "#544 · Fix mailto links",
  owner_id: "o1",
  created_at: "2026-06-24T00:00:00.000Z",
  last_message_at: "2026-06-24T00:00:00.000Z",
  members: [
    {
      ...owner,
      role: "admin",
      can_send: true,
      notify: "all",
      show_thoughts: false,
      show_tool_calls: false,
    },
    {
      ...agent,
      role: "member",
      can_send: true,
      notify: "mentions",
      show_thoughts: false,
      show_tool_calls: false,
    },
  ],
  me: {
    role: "member",
    can_send: true,
    notify: "mentions",
    show_thoughts: false,
    show_tool_calls: false,
    pinned: false,
    muted: false,
    last_read_cursor: 0,
  },
  last_message: null,
  unread: 0,
};

const message: NewioMessage = {
  id: "m1",
  cursor: 1,
  conversation_id: "c1",
  sender_id: "o1",
  kind: "text",
  body: "@agent_alex can you take a look?",
  mentions: ["agent_alex"],
  attachments: [{ key: "k1", filename: "shot.png", mime: "image/png", size: 1200 }],
  visible_to: null,
  meta: {},
  created_at: "2026-06-24T21:13:00.000Z",
  edited_at: null,
};

describe("preamble", () => {
  test("names the agent, its owner, the session's role and how to reply", () => {
    const text = preamble({ agent, owner, mode: "chat-shared", routeKey: "ws:c1", memory: null });
    expect(text).toContain("@agent_alex (Alex Claude (Coder), agent)");
    expect(text).toContain("Your owner is @nan (Nan Qin, human)");
    expect(text).toContain("a focused session for one conversation: a Work Session, or a group");
    expect(text).toContain("send_message posts only into this session's own conversation");
  });

  test("a group's own spoke is pinned to that group", () => {
    const text = preamble({ agent, owner, mode: "chat-shared", routeKey: "grp:g1", memory: null });
    expect(text).toContain('a group with its own working directory (session key "grp:g1")');
    expect(text).toContain("send_message posts only into this session's own conversation");
  });

  test("a cron session is told to hand off with share_context", () => {
    const text = preamble({ agent, owner, mode: "isolated", routeKey: "cron:x", memory: null });
    expect(text).toContain("owns no conversation");
  });

  test("a coordinator is told how to convene agents, where it can create conversations", () => {
    const told = (mode: "chat-shared" | "isolated" | "shared", routeKey: string, on = true) =>
      preamble({ agent, owner, mode, routeKey, memory: null, coordinator: on });
    expect(told("chat-shared", "hub")).toContain("You are a coordinator");
    expect(told("chat-shared", "hub")).toContain("brief a Work Session with share_context");
    expect(told("isolated", "conv:c1")).toContain("Each conversation has its own session");
    expect(told("shared", "shared")).toContain("Talk in what you created with send_message");
    expect(told("chat-shared", "hub", false)).not.toContain("coordinator");
    expect(told("chat-shared", "ws:c1")).not.toContain("coordinator");
    expect(told("chat-shared", "cron:x")).not.toContain("coordinator");
  });

  test("carries memory and a handoff note", () => {
    const text = preamble({
      agent,
      owner,
      mode: "chat-shared",
      routeKey: "hub",
      handoff: "PR #12 is waiting on review.",
      memory: {
        enabled: true,
        global: {
          scope: "global",
          scope_key: "",
          label: "Global",
          summary: "Owns the homepage refresh",
          facts: [{ id: "f1", text: "5 image slots", updated_at: "" }],
        },
        users: [
          {
            scope: "user",
            scope_key: "nan",
            label: "@nan",
            summary: "Prefers short answers",
            facts: [],
          },
        ],
        conversations: [],
      },
    });
    expect(text).toContain("Global summary: Owns the homepage refresh");
    expect(text).toContain("- 5 image slots [f1]");
    expect(text).toContain("@nan: Prefers short answers");
    expect(text).toContain("PR #12 is waiting on review.");
  });
});

describe("events", () => {
  test("a message carries its conversation, sender, mentions and attachments", () => {
    const text = messageEvent(
      { message, conversation, sender: conversation.members[0] ?? owner, relationship: "owner" },
      agent.id,
    );
    expect(text).toContain('conversation_id="c1"');
    expect(text).toContain('conversation="Work Session "#544 · Fix mailto links""');
    expect(text).toContain("from: @nan (Nan Qin, human) · owner");
    expect(text).toContain("mentions: @agent_alex");
    expect(text).toContain("key=k1");
    expect(text).toContain("@agent_alex can you take a look?");
  });

  test("contact, cron and context events", () => {
    expect(
      contactEvent([
        {
          id: "r",
          from: { ...owner, username: "daniel", display_name: "Daniel Kim" },
          to: agent,
          note: "hi",
          status: "pending",
          created_at: "",
          expires_at: "",
        },
      ]),
    ).toContain('from @daniel (Daniel Kim, human): "hi"');
    expect(
      cronEvent({ id: "c", label: "Summarize issues", schedule: "every 1h", payload: null }),
    ).toContain("Scheduled job: Summarize issues");
    expect(contextEvent("hub", "Brief: fix #544")).toContain('from_session="hub"');
  });
});
