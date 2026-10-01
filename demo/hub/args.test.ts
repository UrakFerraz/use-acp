import { describe, expect, test } from "vitest";
import { clientIdFromProtocol, parseArgs, parseDuration } from "./args.ts";

describe("parseDuration", () => {
  test("units, fractions and bare milliseconds", () => {
    expect(parseDuration("24h")).toBe(86_400_000);
    expect(parseDuration("30m")).toBe(1_800_000);
    expect(parseDuration("90s")).toBe(90_000);
    expect(parseDuration("1.5h")).toBe(5_400_000);
    expect(parseDuration("250")).toBe(250);
    expect(parseDuration("2d")).toBe(172_800_000);
  });
  test("rejects anything else", () => {
    expect(() => parseDuration("soon")).toThrow(/not a duration/);
    expect(() => parseDuration("-5m")).toThrow();
  });
});

describe("parseArgs", () => {
  test("flags before --, the agent command after it, untouched", () => {
    expect(
      parseArgs(["--port", "3003", "--idle-ttl", "2h", "--", "npx", "-y", "agent", "--flag"]),
    ).toEqual({
      port: 3003,
      host: undefined,
      idleTtlMs: 7_200_000,
      quiet: false,
      command: ["npx", "-y", "agent", "--flag"],
    });
    expect(parseArgs(["--port", "1", "--host", "127.0.0.1", "--quiet", "--", "x"])).toMatchObject({
      host: "127.0.0.1",
      quiet: true,
    });
  });
  test("a missing port, command, value or an unknown flag is an error that shows the usage", () => {
    expect(() => parseArgs(["--", "agent"])).toThrow(/--port must be/);
    expect(() => parseArgs(["--port", "3003"])).toThrow(/missing the agent command/);
    expect(() => parseArgs(["--port", "3003", "--"])).toThrow(/missing the agent command/);
    expect(() => parseArgs(["--port", "--", "agent"])).toThrow(/--port needs a value/);
    expect(() => parseArgs(["--port", "70000", "--", "a"])).toThrow(/--port must be/);
    expect(() => parseArgs(["--nope", "--port", "1", "--", "a"])).toThrow(/unknown option/);
    expect(() => parseArgs(["--port", "1", "--idle-ttl", "--", "a"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--port", "1", "--idle-ttl", "soon", "--", "a"])).toThrow(
      /not a duration/,
    );
  });
});

describe("clientIdFromProtocol", () => {
  test("reads the id from the subprotocol, and ignores anything else", () => {
    expect(clientIdFromProtocol("acp.client.tab-1_A.b")).toBe("tab-1_A.b");
    expect(clientIdFromProtocol(undefined)).toBeNull();
    expect(clientIdFromProtocol("")).toBeNull();
    expect(clientIdFromProtocol("other.thing")).toBeNull();
    expect(clientIdFromProtocol("acp.client.")).toBeNull();
    expect(clientIdFromProtocol(`acp.client.${"x".repeat(129)}`)).toBeNull();
  });
});
