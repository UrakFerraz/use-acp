import { describe, expect, test } from "vitest";
import { describeTurnError, HUB_META_KEY, hubTurn } from "../client/hub.js";

describe("hubTurn", () => {
  test("reads the turn the hub reports on a load response", () => {
    expect(
      hubTurn({ _meta: { [HUB_META_KEY]: { turn: { startedAt: 1700, inFlight: true } } } }),
    ).toEqual({
      startedAt: 1700,
      inFlight: true,
    });
    expect(
      hubTurn({ _meta: { [HUB_META_KEY]: { turn: { startedAt: 5, inFlight: false } } } }),
    ).toEqual({
      startedAt: 5,
      inFlight: false,
    });
  });

  test("is null for a plain agent, an idle session, or anything malformed", () => {
    for (const response of [
      undefined,
      null,
      "x",
      {},
      { _meta: null },
      { _meta: {} },
      { _meta: { [HUB_META_KEY]: null } },
      { _meta: { [HUB_META_KEY]: { turn: null } } },
      { _meta: { [HUB_META_KEY]: { turn: {} } } },
      { _meta: { [HUB_META_KEY]: { turn: { startedAt: "soon" } } } },
      { _meta: { [HUB_META_KEY]: { turn: { startedAt: Number.NaN } } } },
    ]) {
      expect(hubTurn(response)).toBeNull();
    }
  });
});

describe("describeTurnError", () => {
  test("a JSON-RPC error's message, a string as is, and a fallback for anything else", () => {
    expect(describeTurnError({ code: -32000, message: "boom" })).toBe("boom");
    expect(describeTurnError("plain")).toBe("plain");
    expect(describeTurnError({})).toBe("The turn failed");
    expect(describeTurnError(undefined)).toBe("The turn failed");
  });
});
