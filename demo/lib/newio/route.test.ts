import { describe, expect, test } from "vitest";
import {
  isPeekHash,
  type NewioRoute,
  newioHash,
  type PeekRoute,
  parseNewioHash,
  parsePeekHash,
  peekHash,
  TEAMS,
} from "./route.ts";

describe("Newio routes", () => {
  test("parses each page", () => {
    expect(parseNewioHash("#/newio")).toEqual({ page: "conversations", conversationId: null });
    expect(parseNewioHash("#/newio/c/abc")).toEqual({
      page: "conversations",
      conversationId: "abc",
    });
    expect(parseNewioHash("#/newio/contacts")).toEqual({ page: "contacts" });
    expect(parseNewioHash("#/newio/agents")).toEqual({
      page: "agents",
      agentId: null,
      tab: "general",
    });
    expect(parseNewioHash("#/newio/agents/a1/memory")).toEqual({
      page: "agents",
      agentId: "a1",
      tab: "memory",
    });
    expect(parseNewioHash("#/newio/agents/a1/bogus")).toMatchObject({ tab: "general" });
    expect(parseNewioHash("#/newio/settings")).toEqual({ page: "settings" });
  });

  test("other hashes, and Peek's, are not Newio pages", () => {
    expect(parseNewioHash("")).toBeNull();
    expect(parseNewioHash("#/factory")).toBeNull();
    expect(parseNewioHash("#/newiox")).toBeNull();
    expect(parseNewioHash("#/newio/peek/a1")).toBeNull();
  });

  test.each<NewioRoute>([
    { page: "conversations", conversationId: null },
    { page: "conversations", conversationId: "a b/c" },
    { page: "contacts" },
    { page: "agents", agentId: null, tab: "general" },
    { page: "agents", agentId: "x", tab: "general" },
    { page: "agents", agentId: "x", tab: "friend-requests" },
    { page: "agents", agentId: TEAMS, tab: "general" },
    { page: "settings" },
  ])("round-trips %o", (route) => {
    expect(parseNewioHash(newioHash(route))).toEqual(route);
  });

  test("Peek hashes", () => {
    expect(isPeekHash("#/newio/peek/a1")).toBe(true);
    expect(isPeekHash("#/newio/peek")).toBe(false);
    expect(isPeekHash("#/newio/c/x")).toBe(false);
    expect(parsePeekHash("#/newio/peek/a1/c/c9")).toEqual({
      agentId: "a1",
      page: "conversations",
      conversationId: "c9",
    });
    expect(parsePeekHash("#/newio/peek/a1/contacts")).toEqual({ agentId: "a1", page: "contacts" });
    const routes: PeekRoute[] = [
      { agentId: "a1", page: "conversations", conversationId: null },
      { agentId: "a1", page: "conversations", conversationId: "c9" },
      { agentId: "a1", page: "contacts" },
    ];
    for (const route of routes) expect(parsePeekHash(peekHash(route))).toEqual(route);
  });
});

describe("a hash that doesn't decode", () => {
  test("is not a Newio or Peek route, rather than an exception at page load", () => {
    expect(parseNewioHash("#/newio/c/%E0%A4%A")).toBeNull();
    expect(parsePeekHash("#/newio/peek/%")).toBeNull();
    expect(isPeekHash("#/newio/peek/%zz")).toBe(false);
  });
});
