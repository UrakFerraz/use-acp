import { describe, expect, test } from "vitest";
import { isValidUsername as backendIsValid } from "../../../backend/src/newio/username.ts";
import { dayLabel, fileSize, initials, listTime, messageTime } from "./format.ts";
import { activeMention, completeMention, linkMentions } from "./mentions.ts";
import { isValidUsername } from "./username.ts";

// Built from local parts, so the labels don't depend on the machine's time zone
const now = new Date(2026, 5, 24, 22, 30); // Wed Jun 24 2026, 10:30 PM
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 5, day, hour, minute).toISOString();

describe("time labels", () => {
  test("listTime: time today, Yesterday, weekday this week, then a date", () => {
    expect(listTime(at(24, 21, 52), now)).toBe(messageTime(at(24, 21, 52)));
    expect(listTime(at(23, 9), now)).toBe("Yesterday");
    expect(listTime(at(22, 9), now)).toBe("Mon");
    expect(listTime(at(14, 9), now)).toBe("Jun 14");
    expect(listTime(new Date(2025, 11, 31).toISOString(), now)).toBe("Dec 31, 2025");
  });

  test("messageTime pads the hour like Newio", () => {
    expect(messageTime(at(24, 9, 5))).toBe("09:05 AM");
  });

  test("dayLabel", () => {
    expect(dayLabel(at(24, 1), now)).toBe("Today");
    expect(dayLabel(at(23, 1), now)).toBe("Yesterday");
    expect(dayLabel(at(22, 1), now)).toBe("Monday, June 22");
  });

  test("initials skip a parenthesised role", () => {
    expect(initials("Alex Claude (Coder)")).toBe("AC");
    expect(initials("robert")).toBe("R");
    expect(initials("")).toBe("?");
  });

  test("fileSize", () => {
    expect(fileSize(512)).toBe("512 B");
    expect(fileSize(2048)).toBe("2.0 KB");
    expect(fileSize(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});

describe("mentions", () => {
  test("links known usernames and @everyone, case-insensitively", () => {
    expect(linkMentions("@Agent_Alex can you look? cc @everyone", ["agent_alex"])).toBe(
      "[@Agent_Alex](#mention:agent_alex) can you look? cc [@everyone](#mention:everyone)",
    );
  });

  test("leaves strangers, emails and code alone", () => {
    const body = "@stranger mail a@b.com `@agent_alex` and\n```\n@agent_alex\n```";
    expect(linkMentions(body, ["agent_alex"])).toBe(body);
  });

  test("activeMention finds the mention under the caret", () => {
    expect(activeMention("hi @age", 7)).toEqual({ start: 3, query: "age" });
    expect(activeMention("@", 1)).toEqual({ start: 0, query: "" });
    expect(activeMention("mail a@b", 8)).toBeNull();
    expect(activeMention("hi @age now", 11)).toBeNull();
  });

  test("completeMention replaces the partial name", () => {
    const text = "hi @age, thanks";
    const mention = activeMention(text, 7);
    expect(mention).not.toBeNull();
    if (mention) {
      expect(completeMention(text, mention, "agent_alex")).toEqual({
        text: "hi @agent_alex , thanks",
        caret: 15,
      });
    }
  });
});

describe("username", () => {
  test.each([
    "abc",
    "agent_alex_34",
    "ab",
    "_abc",
    "abc_",
    "ab__c",
    "1abc",
    "x".repeat(25),
  ])("the UI and backend agree on %s", (name) => {
    expect(isValidUsername(name)).toBe(backendIsValid(name));
  });
});
