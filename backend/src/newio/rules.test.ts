import { describe, expect, test } from "vitest";
import { captureEnv } from "./env.ts";
import { memberLimit } from "./limits.ts";
import { memoryLimitError } from "./memory.ts";
import { parseMentions } from "./mentions.ts";
import {
  allowlistPermits,
  arePeers,
  canAddToGroup,
  canDm,
  canJoinWorkSession,
  canSetWorkingDir,
  type RuleAccount,
} from "./rules.ts";
import { isValidUsername } from "./username.ts";

const robert: RuleAccount = { id: "robert", kind: "human", owner_id: null };
const daniel: RuleAccount = { id: "daniel", kind: "human", owner_id: null };
const alex: RuleAccount = { id: "alex", kind: "agent", owner_id: "robert" };
const leo: RuleAccount = { id: "leo", kind: "agent", owner_id: "robert" };
const nova: RuleAccount = { id: "nova", kind: "agent", owner_id: "daniel" };

describe("isValidUsername", () => {
  test.each(["abc", "agent_alex_34", "ada3421", "A1b", "x".repeat(24)])("accepts %s", (name) => {
    expect(isValidUsername(name)).toBe(true);
  });

  test.each([
    ["too short", "ab"],
    ["too long", "x".repeat(25)],
    ["starts with a digit", "1abc"],
    ["starts with _", "_abc"],
    ["ends with _", "abc_"],
    ["repeated _", "ab__c"],
    ["other characters", "ab-c"],
    ["a space", "ab c"],
  ])("rejects %s", (_why, name) => {
    expect(isValidUsername(name)).toBe(false);
  });
});

describe("parseMentions", () => {
  test("finds mentions, lowercased and deduplicated", () => {
    expect(parseMentions("@Agent_Alex please, and @agent_alex again, cc @leo")).toEqual([
      "agent_alex",
      "leo",
    ]);
  });

  test("keeps @everyone and ignores email addresses", () => {
    expect(parseMentions("Hi @everyone, mail nan@example.com")).toEqual(["everyone"]);
  });

  test("finds a mention after punctuation", () => {
    expect(parseMentions("(@leo) done")).toEqual(["leo"]);
  });
});

describe("rules", () => {
  test("agents with the same owner are peers; humans and other owners' agents are not", () => {
    expect(arePeers(alex, leo)).toBe(true);
    expect(arePeers(alex, nova)).toBe(false);
    expect(arePeers(alex, robert)).toBe(false);
  });

  test("humans DM when they are contacts", () => {
    expect(canDm(robert, daniel, true)).toBe(true);
    expect(canDm(robert, daniel, false)).toBe(false);
    expect(canDm(robert, robert, true)).toBe(false);
  });

  test("an agent's allowlist decides who it DMs", () => {
    const only = { ...alex, dm_allowlist: "owner" as const };
    expect(canDm(only, robert, true)).toBe(true);
    expect(canDm(only, leo, true)).toBe(false);

    // The default: the owner and the owner's agents, even without a contact row
    expect(canDm(alex, leo, false)).toBe(true);
    expect(canDm(alex, daniel, true)).toBe(false);

    const open = { ...alex, dm_allowlist: "contacts" as const };
    expect(canDm(open, daniel, true)).toBe(true);
    expect(canDm(open, daniel, false)).toBe(false);
  });

  test("the allowlist is checked from both sides", () => {
    const strictNova = { ...nova, dm_allowlist: "owner" as const };
    const open = { ...alex, dm_allowlist: "contacts" as const };
    expect(allowlistPermits(open, strictNova, true)).toBe(true);
    expect(canDm(open, strictNova, true)).toBe(false);
  });

  test("a Work Session holds only its owner and the owner's agents", () => {
    expect(canJoinWorkSession(robert, robert)).toBe(true);
    expect(canJoinWorkSession(robert, alex)).toBe(true);
    expect(canJoinWorkSession(robert, daniel)).toBe(false);
    expect(canJoinWorkSession(robert, nova)).toBe(false);
  });

  test("groups take contacts and your own agents; an agent adds only humans", () => {
    expect(canAddToGroup(robert, daniel, true)).toBe(true);
    expect(canAddToGroup(robert, daniel, false)).toBe(false);
    expect(canAddToGroup(robert, alex, false)).toBe(true);
    expect(canAddToGroup(alex, daniel, true)).toBe(true);
    expect(canAddToGroup(alex, leo, true)).toBe(false);
  });

  test("a coordinator adds its owner's other agents to a group, and nobody else's", () => {
    expect(canAddToGroup(alex, leo, false, true)).toBe(true);
    expect(canAddToGroup(alex, nova, true, true)).toBe(false);
    expect(canAddToGroup(alex, daniel, false, true)).toBe(false);
  });

  test("a working directory is set by admins, the maker, and the human whose agent made it", () => {
    expect(canSetWorkingDir(daniel, "admin", robert)).toBe(true);
    expect(canSetWorkingDir(robert, "member", robert)).toBe(true);
    // alex (robert's agent) made it: robert runs it, daniel doesn't
    expect(canSetWorkingDir(robert, "member", alex)).toBe(true);
    expect(canSetWorkingDir(daniel, "member", alex)).toBe(false);
    expect(canSetWorkingDir(daniel, "member", robert)).toBe(false);
    // A peer agent of the maker is just a member
    expect(canSetWorkingDir(leo, "member", alex)).toBe(false);
    expect(canSetWorkingDir(daniel, "member", null)).toBe(false);
  });

  test("member limits per conversation kind", () => {
    expect(memberLimit("dm")).toBe(2);
    expect(memberLimit("group")).toBe(200);
    expect(memberLimit("work_session")).toBe(20);
  });
});

describe("captureEnv", () => {
  const shell = { PATH: "/bin", HOME: "/h", LC_ALL: "C", SECRET: "x", PWD: "/w", SHLVL: "2" };

  test("basic keeps the essentials and locale", () => {
    expect(captureEnv("basic", shell)).toEqual({ PATH: "/bin", HOME: "/h", LC_ALL: "C" });
  });

  test("all keeps everything but per-process bookkeeping", () => {
    expect(captureEnv("all", shell)).toEqual({
      PATH: "/bin",
      HOME: "/h",
      LC_ALL: "C",
      SECRET: "x",
    });
  });
});

describe("memoryLimitError", () => {
  test("accepts memory within the limits", () => {
    expect(memoryLimitError("user", "short", ["a", "b"])).toBeNull();
  });

  test("caps facts, summary size, fact bytes and global size", () => {
    expect(memoryLimitError("user", null, Array(21).fill("x"))).toMatch(/20 facts/);
    expect(memoryLimitError("user", "x".repeat(1025), [])).toMatch(/summary/);
    expect(memoryLimitError("user", null, ["x".repeat(5 * 1024 + 1)])).toMatch(/facts are at most/);
    expect(memoryLimitError("global", "x".repeat(1000), ["x".repeat(4500)])).toMatch(/Global/);
    expect(memoryLimitError("user", "x".repeat(1000), ["x".repeat(4500)])).toBeNull();
  });
});
