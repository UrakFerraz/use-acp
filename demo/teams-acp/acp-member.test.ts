import { describe, expect, test } from "vitest";
import { guardedUrl } from "./acp-member.ts";

describe("guardedUrl", () => {
  test("tags the hub URL with who the member works for and its name", () => {
    expect(
      guardedUrl("ws://localhost:3003/message", { origin: "agents-teams", label: "geo writer" }),
    ).toBe("ws://localhost:3003/message?guard=agents-teams&label=geo+writer");
  });
  test("leaves the URL alone without a guard, or without a URL", () => {
    expect(guardedUrl("ws://localhost:3003/message", undefined)).toBe(
      "ws://localhost:3003/message",
    );
    expect(guardedUrl("", { origin: "software-factory", label: "builder" })).toBe("");
  });
});
