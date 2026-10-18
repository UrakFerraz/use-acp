import { describe, expect, test } from "vitest";
import type {
  ConversationKind,
  NewioConversation,
  NewioMember,
} from "../../../backend/src/newio/contract.ts";
import { inTeam, teamConversations, teamSize } from "./teams.ts";

const member = (id: string): NewioMember => ({
  id,
  kind: "agent",
  username: id,
  display_name: id,
  bio: "",
  role: "member",
  avatar_url: null,
  owner_id: "owner",
  created_at: "2026-06-22T00:00:00.000Z",
  can_send: true,
  notify: "all",
  show_thoughts: false,
  show_tool_calls: false,
});

const conversation = (
  id: string,
  kind: ConversationKind,
  title: string | null,
  members: string[] = ["owner"],
): NewioConversation => ({
  id,
  kind,
  title,
  owner_id: "owner",
  created_at: "2026-06-24T09:00:00.000Z",
  last_message_at: "2026-06-24T09:00:00.000Z",
  members: members.map(member),
  me: {
    role: "admin",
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
});

describe("teamConversations", () => {
  test("groups by title, then Work Sessions, and never DMs", () => {
    const teams = teamConversations(
      [
        conversation("w1", "work_session", "Bug bash"),
        conversation("d1", "dm", null, ["owner", "cleo"]),
        conversation("g1", "group", "Software Engineering"),
        conversation("g2", "group", "Creative Design"),
      ],
      "owner",
    );
    expect(teams.map((team) => team.id)).toEqual(["g2", "g1", "w1"]);
  });
});

describe("inTeam", () => {
  test("is whether the agent is a member", () => {
    const team = conversation("g1", "group", "Reverse Engineering", ["owner", "cleo"]);
    expect(inTeam(team, "cleo")).toBe(true);
    expect(inTeam(team, "frank")).toBe(false);
  });
});

describe("teamSize", () => {
  test("counts members, and names a Work Session", () => {
    expect(teamSize(conversation("g1", "group", "One", ["owner"]))).toBe("1 member");
    expect(teamSize(conversation("g2", "group", "Two", ["owner", "cleo"]))).toBe("2 members");
    expect(teamSize(conversation("w1", "work_session", "Bug bash", ["owner", "cleo"]))).toBe(
      "Work Session · 2 members",
    );
  });
});
