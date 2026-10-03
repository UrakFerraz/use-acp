import { describe, expect, test } from "vitest";
import { portInUseMessage } from "./port-holder.ts";
import { formatTrace } from "./trace.ts";

describe("formatTrace", () => {
  test("expands a JSON-RPC message under stdio-to-ws's labels", () => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "session/prompt",
      params: { sessionId: "s1", prompt: [{ type: "text", text: "hi" }] },
    });
    const line = formatTrace("to-agent", "8195d897", text, false);
    expect(line.startsWith("[Client → Server] 8195d897: {")).toBe(true);
    expect(line).toContain("method: 'session/prompt'");
    // Nested five levels deep, not cut off at [Object]
    expect(line).toContain("text: 'hi'");
    expect(formatTrace("from-agent", "#2", text, false).startsWith("[Server → Client] #2: {")).toBe(
      true,
    );
  });

  test("colours only when asked", () => {
    const text = JSON.stringify({ id: 1 });
    expect(formatTrace("to-agent", "#1", text, false)).not.toContain("\u001b[");
    expect(formatTrace("to-agent", "#1", text, true)).toContain("\u001b[");
  });

  test("passes through what isn't JSON", () => {
    expect(formatTrace("from-agent", "#1", "npm warn something", false)).toBe(
      "[Server → Client] #1: npm warn something",
    );
  });
});

describe("portInUseMessage", () => {
  const factory = ["node", "demo/software-factory-acp/index.ts", "--workspace", "/w"];

  test("the same hub already running", () => {
    expect(portInUseMessage(3009, factory, factory)).toBe(
      'port 3009 already has this hub running ("node demo/software-factory-acp/index.ts --workspace /w"). Nothing to start: use it, or stop it first (Ctrl-C in its terminal).',
    );
  });

  test("a hub for another agent", () => {
    expect(portInUseMessage(3009, ["opencode", "acp"], factory)).toBe(
      'port 3009 is taken by a hub for "node demo/software-factory-acp/index.ts --workspace /w". Stop it first, or use this agent\'s own port.',
    );
  });

  test("something that isn't a hub", () => {
    expect(portInUseMessage(3009, factory, null)).toBe(
      "port 3009 is already in use by another program.",
    );
  });
});
